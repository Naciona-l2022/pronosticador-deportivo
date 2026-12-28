/**
 * Centro de Partidos y Marcadores.
 *
 * Fuentes (de más a menos fresca):
 *  1. The Odds API `/scores`  → marcador en directo y resultados de los últimos
 *     3 días. Cuesta créditos (1 sin `daysFrom`, 2 con `daysFrom`), por eso solo
 *     se pide cuando hay un partido que pudo empezar o resultados que faltan.
 *  2. The Odds API `/events`  → agenda (gratis, no descuenta cuota).
 *  3. TheSportsDB (clave gratuita "123") → resultados por jornada y escudos.
 *     El plan gratuito limita algunas consultas (p. ej. 3 partidos por día en
 *     `eventsday`), por eso esos datos se marcan como parciales.
 *
 * Nada se inventa: si un feed no trae minuto, período o marcador, no se muestra.
 * Todas las respuestas se guardan en sessionStorage (sin la clave de la API).
 */

import type { Parley, ParleyLeg, Sport } from '../types'
import {
  isSettleableLeg,
  SCORE_MARKETS,
  legMatchKey,
  sameTeamName,
  type FinalScore,
} from '../utils/parleySettlement'
import { parseEvent } from '../utils/matches'
import { DAY_MS, addDays, bogotaDateKey, bogotaMidnight, weekDays, weekRange } from '../utils/week'
import { fetchLiveDay, hasLiveFeed, inferLeagueKey, type LiveGame } from './liveScoreService'
import { sportsDbGet } from './sportsDbClient'
import { currentOddsBlock, lastOddsRemaining, oddsProxyEnabled, oddsProxyGet } from './oddsProxy'

/* ------------------------------------------------------------------ */
/* Tipos públicos                                                      */
/* ------------------------------------------------------------------ */

export type MatchStatus = 'live' | 'finished' | 'upcoming' | 'postponed' | 'unknown'

/**
 * - `odds_live`: marcador o estado confirmado por The Odds API /scores.
 * - `odds_agenda`: horario de The Odds API /events (sin marcador).
 * - `sportsdb`: agenda/resultados de TheSportsDB.
 * - `espn`: marcador en vivo/final del scoreboard público de ESPN (gratis).
 */
export type MatchSource = 'espn' | 'odds_live' | 'odds_agenda' | 'sportsdb'

export interface CenterMatch {
  id: string
  sport: Sport
  leagueKey: string
  leagueName: string
  leagueBadge: string | null
  home: string
  away: string
  homeBadge: string | null
  awayBadge: string | null
  /** Inicio real en ISO (UTC). */
  start: string
  status: MatchStatus
  homeScore: number | null
  awayScore: number | null
  /** Minuto o período solo si el feed lo trae. */
  detail: string | null
  source: MatchSource
  sources: MatchSource[]
  /** Hora de la última actualización del marcador según el feed. */
  lastUpdate: string | null
}

export type LeagueGroupName =
  | 'Ligas top europeas'
  | 'Copas europeas'
  | 'Selecciones y torneos'
  | 'Copas nacionales'
  | 'Sudamérica'
  | 'Otras ligas'
  | 'NBA'
  | 'Baloncesto internacional'
  | 'Torneos de tenis'

export interface LeagueOption {
  key: string
  sport: Sport
  name: string
  group: LeagueGroupName
  oddsKey: string | null
  tsdbId: string | null
  /**
   * Listada por respaldo (sin catálogo de The Odds API): agenda y marcador
   * solo de ESPN. Las secundarias piden solo los días cercanos a hoy.
   */
  espnFallback?: 'core' | 'light'
}

export type FeedState = 'ok' | 'partial' | 'error' | 'skipped'

export interface FeedNote {
  id: string
  label: string
  state: FeedState
  message: string
}

export interface MatchCenterSnapshot {
  sport: Sport
  weekStart: string
  leagues: LeagueOption[]
  matches: CenterMatch[]
  feeds: FeedNote[]
  loading: boolean
  /** Créditos restantes de The Odds API, si la API los informó. */
  requestsRemaining: number | null
  hasOddsKey: boolean
  updatedAt: number
}

export interface MatchCenterQuery {
  sport: Sport
  weekStart: string
  /** 'all' o la clave de una liga. */
  leagueKey: string
  force?: boolean
}

/* ------------------------------------------------------------------ */
/* Catálogo de ligas                                                   */
/* ------------------------------------------------------------------ */

interface CatalogEntry {
  oddsKey: string | null
  tsdbId: string | null
  name: string
  group: LeagueGroupName
  /** Con "Todas las ligas" se consultan resultados en TheSportsDB. */
  core?: boolean
  /** Liga solo en ESPN (The Odds API no la ofrece), p. ej. 'espn:col.1'. */
  espnKey?: string
  /** País o confederación, para el resumen de Sudamérica. */
  country?: SouthAmericaCountry
}

export type SouthAmericaCountry = 'Colombia' | 'Argentina' | 'Brasil' | 'Chile' | 'CONMEBOL'

const SOCCER_CATALOG: CatalogEntry[] = [
  { oddsKey: 'soccer_epl', tsdbId: '4328', name: 'Premier League', group: 'Ligas top europeas', core: true },
  { oddsKey: 'soccer_spain_la_liga', tsdbId: '4335', name: 'LaLiga', group: 'Ligas top europeas', core: true },
  { oddsKey: 'soccer_italy_serie_a', tsdbId: '4332', name: 'Serie A', group: 'Ligas top europeas', core: true },
  { oddsKey: 'soccer_germany_bundesliga', tsdbId: '4331', name: 'Bundesliga', group: 'Ligas top europeas', core: true },
  { oddsKey: 'soccer_france_ligue_one', tsdbId: '4334', name: 'Ligue 1', group: 'Ligas top europeas', core: true },
  { oddsKey: 'soccer_uefa_champs_league', tsdbId: '4480', name: 'Champions League', group: 'Copas europeas', core: true },
  { oddsKey: 'soccer_uefa_europa_league', tsdbId: '4481', name: 'Europa League', group: 'Copas europeas' },
  { oddsKey: 'soccer_uefa_europa_conference_league', tsdbId: null, name: 'Conference League', group: 'Copas europeas' },
  { oddsKey: 'soccer_uefa_nations_league', tsdbId: null, name: 'UEFA Nations League', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_fifa_world_cup', tsdbId: null, name: 'Copa Mundial FIFA', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_fifa_world_cup_qualifiers_europe', tsdbId: null, name: 'Eliminatorias UEFA', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_fifa_world_cup_qualifiers_south_america', tsdbId: null, name: 'Eliminatorias CONMEBOL', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_conmebol_copa_america', tsdbId: null, name: 'Copa América', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_international_friendlies', tsdbId: null, name: 'Amistosos internacionales', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_spain_copa_del_rey', tsdbId: null, name: 'Copa del Rey', group: 'Copas nacionales' },
  { oddsKey: 'soccer_italy_coppa_italia', tsdbId: null, name: 'Coppa Italia', group: 'Copas nacionales' },
  { oddsKey: 'soccer_germany_dfb_pokal', tsdbId: null, name: 'DFB-Pokal', group: 'Copas nacionales' },
  { oddsKey: 'soccer_france_coupe_de_france', tsdbId: null, name: 'Coupe de France', group: 'Copas nacionales' },
  { oddsKey: 'soccer_england_efl_cup', tsdbId: null, name: 'EFL Cup', group: 'Copas nacionales' },
  { oddsKey: 'soccer_portugal_primeira_liga', tsdbId: '4344', name: 'Primeira Liga', group: 'Otras ligas' },
  { oddsKey: 'soccer_netherlands_eredivisie', tsdbId: '4337', name: 'Eredivisie', group: 'Otras ligas' },
  { oddsKey: 'soccer_efl_champ', tsdbId: null, name: 'Championship', group: 'Otras ligas' },
  { oddsKey: 'soccer_usa_mls', tsdbId: '4346', name: 'MLS', group: 'Otras ligas' },
  { oddsKey: 'soccer_mexico_ligamx', tsdbId: null, name: 'Liga MX', group: 'Otras ligas' },
  // Sudamérica: se listan siempre (aunque The Odds API esté en receso) porque
  // ESPN da agenda y marcador gratis; así nunca parece que se ocultan.
  { oddsKey: null, espnKey: 'espn:col.1', tsdbId: null, name: 'Liga BetPlay (Colombia)', group: 'Sudamérica', country: 'Colombia' },
  { oddsKey: null, espnKey: 'espn:col.copa', tsdbId: null, name: 'Copa Colombia', group: 'Sudamérica', country: 'Colombia' },
  { oddsKey: 'soccer_argentina_primera_division', tsdbId: null, name: 'Liga Profesional Argentina', group: 'Sudamérica', country: 'Argentina' },
  { oddsKey: null, espnKey: 'espn:arg.copa', tsdbId: null, name: 'Copa Argentina', group: 'Sudamérica', country: 'Argentina' },
  { oddsKey: 'soccer_brazil_campeonato', tsdbId: null, name: 'Brasileirão Série A', group: 'Sudamérica', country: 'Brasil' },
  { oddsKey: 'soccer_brazil_serie_b', tsdbId: null, name: 'Brasileirão Série B', group: 'Sudamérica', country: 'Brasil' },
  { oddsKey: 'soccer_chile_campeonato', tsdbId: null, name: 'Primera División de Chile', group: 'Sudamérica', country: 'Chile' },
  { oddsKey: 'soccer_conmebol_copa_libertadores', tsdbId: null, name: 'Copa Libertadores', group: 'Sudamérica', country: 'CONMEBOL' },
  { oddsKey: 'soccer_conmebol_copa_sudamericana', tsdbId: null, name: 'Copa Sudamericana', group: 'Sudamérica', country: 'CONMEBOL' },
]

/** Claves de The Odds API de Sudamérica (para saber si hay cuotas reales). */
export const SOUTH_AMERICA_ODDS_KEYS = new Set(
  SOCCER_CATALOG.filter((entry) => entry.country && entry.oddsKey).map((entry) => entry.oddsKey as string),
)

const BASKETBALL_CATALOG: CatalogEntry[] = [
  { oddsKey: 'basketball_nba', tsdbId: '4387', name: 'NBA', group: 'NBA', core: true },
  { oddsKey: 'basketball_euroleague', tsdbId: '4546', name: 'EuroLeague', group: 'Baloncesto internacional' },
]

/** Sin clave de The Odds API la agenda sale solo de TheSportsDB. */
const SPORTSDB_ONLY: Record<Sport, string[]> = {
  futbol: ['4328', '4335', '4332', '4331', '4334', '4480'],
  baloncesto: ['4387'],
  tenis: [],
}

/* ------------------------------------------------------------------ */
/* Configuración y caché                                               */
/* ------------------------------------------------------------------ */

const CACHE_PREFIX = 'pronosticador-pro:match-center:v1:'
const MIN = 60 * 1000
const TTL = {
  sports: 6 * 60 * MIN,
  events: 30 * MIN,
  scoresLive: 3 * MIN,
  scores: 20 * MIN,
  tsdbRecent: 15 * MIN,
  tsdbPast: 12 * 60 * MIN,
} as const
/** Por debajo de esta cuota no se piden marcadores a The Odds API. */
const MIN_CREDITS_FOR_SCORES = 25
/** Con "Actualizar marcadores", /scores de The Odds API se repite como mucho cada 60 s. */
const SOFT_FORCE_MAX_AGE_MS = 60 * 1000
const LIVE_WINDOW_MS: Record<Sport, number> = {
  futbol: 2.5 * 60 * MIN,
  baloncesto: 3 * 60 * MIN,
  tenis: 5 * 60 * MIN,
}
const ODDS_SCORES_DAYS = 3
const SAME_MATCH_WINDOW_MS = 18 * 60 * MIN

interface CacheEntry {
  at: number
  ttl: number
  data: unknown
}

function readCache(key: string, allowStale = false, maxAgeMs?: number): unknown | undefined {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return undefined
    const entry = JSON.parse(raw) as CacheEntry
    const age = Date.now() - entry.at
    if (!allowStale && age > Math.min(entry.ttl, maxAgeMs ?? Infinity)) return undefined
    return entry.data
  } catch {
    return undefined
  }
}

function writeCache(key: string, data: unknown, ttl: number) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), ttl, data }))
  } catch {
    // Sin espacio: se ignora, la próxima carga vuelve a consultar.
  }
}

/**
 * The Odds API va siempre por el Worker (/api/odds): la clave está en el
 * servidor. Devuelve null si el intermediario está desactivado.
 */
function oddsConfig(): { proxy: true } | null {
  return oddsProxyEnabled() ? { proxy: true } : null
}

let lastRemaining: number | null = null

async function oddsGet(
  path: string,
  params: Record<string, string>,
  ttl: number,
  /** 'soft': ignora la caché solo si tiene más de 60 s (cuida los créditos). */
  force: boolean | 'soft',
): Promise<{ data: unknown; fromCache: boolean } | null> {
  if (!oddsConfig()) return null
  const query = new URLSearchParams(params)
  const cacheKey = `odds:${path}?${query.toString()}`
  if (force !== true) {
    const cached = readCache(cacheKey, false, force === 'soft' ? SOFT_FORCE_MAX_AGE_MS : undefined)
    if (cached !== undefined) return { data: cached, fromCache: true }
  }

  try {
    // Con bloqueo (sin créditos o clave inválida) solo se pide lo guardado en
    // el Worker: nunca gasta créditos y aprovecha lo que ya consultaron otros.
    const { data } = await oddsProxyGet(path, params, { cacheOnly: currentOddsBlock() !== null })
    writeCache(cacheKey, data, ttl)
    return { data, fromCache: false }
  } catch {
    // Si falla, se usa lo último guardado aunque esté vencido.
    const stale = readCache(cacheKey, true)
    return stale === undefined ? null : { data: stale, fromCache: true }
  } finally {
    const remaining = lastOddsRemaining()
    if (remaining !== null) lastRemaining = remaining
    if (currentOddsBlock()?.code === 'OUT_OF_USAGE_CREDITS') lastRemaining = 0
  }
}

async function tsdbGet(path: string, ttl: number, force: boolean): Promise<unknown | null> {
  const cacheKey = `tsdb:${path}`
  if (!force) {
    const cached = readCache(cacheKey)
    if (cached !== undefined) return cached
  }
  const data = await sportsDbGet(path, { priority: true })
  if (data === null) {
    const stale = readCache(cacheKey, true)
    return stale === undefined ? null : stale
  }
  writeCache(cacheKey, data, ttl)
  return data
}

/* ------------------------------------------------------------------ */
/* Utilidades de parseo                                                */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function httpUrl(value: unknown): string | null {
  const raw = text(value)
  return raw && /^https:\/\//i.test(raw) ? raw : null
}

function score(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function isoOrNull(value: string | null): string | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

/** Misma comparación normalizada que la liquidación de parleys. */
export function sameTeam(a: string, b: string): boolean {
  return sameTeamName(a, b)
}

/* ------------------------------------------------------------------ */
/* The Odds API → partidos                                             */
/* ------------------------------------------------------------------ */

interface OddsSportRow {
  key: string
  title: string
  group: string
  active: boolean
  hasOutrights: boolean
}

function parseOddsSports(payload: unknown): OddsSportRow[] {
  if (!Array.isArray(payload)) return []
  return payload.flatMap((row) => {
    if (!isRecord(row)) return []
    const key = text(row.key)
    if (!key) return []
    return [
      {
        key,
        title: text(row.title) ?? key,
        group: text(row.group) ?? '',
        active: row.active === true,
        hasOutrights: row.has_outrights === true,
      },
    ]
  })
}

function tennisName(title: string): string {
  return title.replace(/^ATP\s/i, 'ATP · ').replace(/^WTA\s/i, 'WTA · ')
}

function buildLeagueOptions(sport: Sport, active: OddsSportRow[] | null): LeagueOption[] {
  if (!active) {
    // Sin catálogo de The Odds API (sin clave, sin créditos o límite 429):
    // todas las ligas del catálogo que ESPN cubre gratis (Copa del Rey,
    // Conference League, EFL Cup, …) siguen en la agenda, sin pedir cuotas.
    // Las que ESPN no cubre salen de TheSportsDB si está disponible.
    if (sport === 'tenis') return []
    const ids = new Set(SPORTSDB_ONLY[sport])
    const catalog = sport === 'futbol' ? SOCCER_CATALOG : BASKETBALL_CATALOG
    return catalog.flatMap((entry): LeagueOption[] => {
      const key = entry.oddsKey ?? entry.espnKey ?? null
      if (key && hasLiveFeed(key)) {
        return [
          {
            key,
            sport,
            name: entry.name,
            group: entry.group,
            oddsKey: null,
            tsdbId: entry.tsdbId,
            espnFallback: entry.core || entry.country ? 'core' : 'light',
          },
        ]
      }
      if (entry.tsdbId && ids.has(entry.tsdbId)) {
        return [{ key: `tsdb:${entry.tsdbId}`, sport, name: entry.name, group: entry.group, oddsKey: null, tsdbId: entry.tsdbId }]
      }
      return []
    })
  }

  const activeKeys = new Set(active.filter((row) => row.active && !row.hasOutrights).map((row) => row.key))

  if (sport === 'tenis') {
    return active
      .filter((row) => row.group === 'Tennis' && activeKeys.has(row.key))
      .map((row) => ({
        key: row.key,
        sport,
        name: tennisName(row.title),
        group: 'Torneos de tenis' as const,
        oddsKey: row.key,
        tsdbId: null,
      }))
  }

  const catalog = sport === 'futbol' ? SOCCER_CATALOG : BASKETBALL_CATALOG
  return catalog.flatMap((entry): LeagueOption[] => {
    const oddsActive = Boolean(entry.oddsKey && activeKeys.has(entry.oddsKey))
    // Sudamérica se lista siempre que ESPN la cubra; sin temporada activa en
    // The Odds API no se piden cuotas (oddsKey null) y no se gastan créditos.
    // Lo mismo para cualquier liga que ESPN cubra (Copa del Rey, EFL Cup,
    // Conference League…): su jornada se ve aunque The Odds API no la tenga
    // activa; sin temporada activa allí no se piden cuotas.
    const key = entry.oddsKey ?? entry.espnKey ?? null
    const espn = key !== null && hasLiveFeed(key)
    const listed = oddsActive || espn
    if (!listed || !key) return []
    return [
      {
        key,
        sport,
        name: entry.name,
        group: entry.group,
        oddsKey: oddsActive ? entry.oddsKey : null,
        tsdbId: entry.tsdbId,
        ...(!oddsActive && espn ? { espnFallback: entry.core || entry.country ? ('core' as const) : ('light' as const) } : {}),
      },
    ]
  })
}

function oddsEventToMatch(league: LeagueOption, raw: unknown): CenterMatch | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id)
  const home = text(raw.home_team)
  const away = text(raw.away_team)
  const start = isoOrNull(text(raw.commence_time))
  if (!id || !home || !away || !start) return null
  return {
    id: `odds:${id}`,
    sport: league.sport,
    leagueKey: league.key,
    leagueName: league.name,
    leagueBadge: null,
    home,
    away,
    homeBadge: null,
    awayBadge: null,
    start,
    status: Date.parse(start) > Date.now() ? 'upcoming' : 'unknown',
    homeScore: null,
    awayScore: null,
    detail: null,
    source: 'odds_agenda',
    sources: ['odds_agenda'],
    lastUpdate: null,
  }
}

/** Aplica /scores sobre la agenda (o crea el partido si no estaba). */
function applyOddsScores(league: LeagueOption, matches: Map<string, CenterMatch>, payload: unknown) {
  if (!Array.isArray(payload)) return
  for (const raw of payload) {
    if (!isRecord(raw)) continue
    const base = matches.get(`odds:${text(raw.id) ?? ''}`) ?? oddsEventToMatch(league, raw)
    if (!base) continue
    const scores = Array.isArray(raw.scores) ? raw.scores.filter(isRecord) : null
    const homeScore = scores?.find((row) => text(row.name) === base.home)
    const awayScore = scores?.find((row) => text(row.name) === base.away)
    const completed = raw.completed === true
    const started = Date.parse(base.start) <= Date.now()

    const next: CenterMatch = { ...base, lastUpdate: text(raw.last_update) }
    if (completed) {
      next.status = 'finished'
    } else if (started && scores) {
      next.status = 'live'
    }
    if (homeScore && awayScore) {
      next.homeScore = score(homeScore.score)
      next.awayScore = score(awayScore.score)
    }
    if (next.status === 'live' || next.status === 'finished') {
      next.source = 'odds_live'
      next.sources = Array.from(new Set<MatchSource>([...base.sources, 'odds_live']))
    }
    matches.set(next.id, next)
  }
}

/* ------------------------------------------------------------------ */
/* TheSportsDB → partidos                                              */
/* ------------------------------------------------------------------ */

const TSDB_LIVE_DETAIL: Record<string, string | null> = {
  '1H': '1.er tiempo',
  '2H': '2.º tiempo',
  HT: 'Descanso',
  ET: 'Prórroga',
  BT: 'Pausa prórroga',
  P: 'Penales',
  Q1: '1.er cuarto',
  Q2: '2.º cuarto',
  Q3: '3.er cuarto',
  Q4: '4.º cuarto',
  OT: 'Tiempo extra',
  BREAK: 'Pausa',
  LIVE: null,
}
const TSDB_FINISHED = new Set(['FT', 'AET', 'PEN', 'AOT', 'MATCH FINISHED', 'FINISHED'])
const TSDB_POSTPONED = new Set(['PST', 'CANC', 'ABD', 'SUSP', 'INT', 'POSTPONED', 'CANCELLED'])

function tsdbStatus(raw: Record<string, unknown>, start: string): Pick<CenterMatch, 'status' | 'detail'> {
  const status = (text(raw.strStatus) ?? '').toUpperCase()
  const progress = text(raw.strProgress)
  if (text(raw.strPostponed)?.toLowerCase() === 'yes' || TSDB_POSTPONED.has(status)) {
    return { status: 'postponed', detail: null }
  }
  // Sin haber llegado la hora de inicio no hay partido en juego ni terminado.
  if (Date.parse(start) > Date.now() + 5 * MIN) return { status: 'upcoming', detail: null }
  if (TSDB_FINISHED.has(status)) return { status: 'finished', detail: null }
  if (status in TSDB_LIVE_DETAIL) {
    const minute = progress && /^\d+/.test(progress) ? `${progress.replace(/'+$/, '')}'` : null
    return { status: 'live', detail: minute ?? TSDB_LIVE_DETAIL[status] ?? null }
  }
  const hasScore = score(raw.intHomeScore) !== null && score(raw.intAwayScore) !== null
  if (Date.parse(start) > Date.now()) return { status: 'upcoming', detail: null }
  // Empezó según horario pero el feed no confirma estado.
  return { status: hasScore && status !== 'NS' ? 'finished' : 'unknown', detail: null }
}

function tsdbEventToMatch(league: LeagueOption, raw: unknown): CenterMatch | null {
  if (!isRecord(raw)) return null
  const id = text(raw.idEvent)
  const home = text(raw.strHomeTeam)
  const away = text(raw.strAwayTeam)
  const timestamp = text(raw.strTimestamp)
  const start = isoOrNull(
    timestamp ? (/[zZ]|[+-]\d\d:?\d\d$/.test(timestamp) ? timestamp : `${timestamp}Z`) : null,
  )
  if (!id || !home || !away || !start) return null
  const { status, detail } = tsdbStatus(raw, start)
  const hasScore = status === 'live' || status === 'finished'
  return {
    id: `tsdb:${id}`,
    sport: league.sport,
    leagueKey: league.key,
    leagueName: league.name,
    leagueBadge: httpUrl(raw.strLeagueBadge),
    home,
    away,
    homeBadge: httpUrl(raw.strHomeTeamBadge),
    awayBadge: httpUrl(raw.strAwayTeamBadge),
    start,
    status,
    homeScore: hasScore ? score(raw.intHomeScore) : null,
    awayScore: hasScore ? score(raw.intAwayScore) : null,
    detail,
    source: 'sportsdb',
    sources: ['sportsdb'],
    lastUpdate: null,
  }
}

function tsdbEvents(payload: unknown): unknown[] {
  if (!isRecord(payload)) return []
  const events = payload.events ?? payload.results
  return Array.isArray(events) ? events : []
}

/** Prioridad de cada fuente para estado y marcador. */
const SOURCE_RANK: Record<MatchSource, number> = {
  espn: 3,
  odds_live: 2,
  sportsdb: 1,
  odds_agenda: 0,
}

/**
 * Une dos versiones del mismo partido. Estado y marcador salen de la fuente
 * más fresca (ESPN > The Odds API /scores > TheSportsDB > agenda); a igual
 * prioridad gana la versión entrante (más reciente). El id de The Odds API se
 * conserva para enlazar cuotas y liquidar parleys.
 */
function combineMatches(current: CenterMatch, incoming: CenterMatch): CenterMatch {
  let best = SOURCE_RANK[incoming.source] >= SOURCE_RANK[current.source] ? incoming : current
  let other = best === incoming ? current : incoming
  // Una fuente sin estado confirmado no pisa a otra que sí lo tiene.
  if (best.status === 'unknown' && other.status !== 'unknown' && other.status !== 'upcoming') {
    ;[best, other] = [other, best]
  }
  const id = current.id.startsWith('odds:')
    ? current.id
    : incoming.id.startsWith('odds:')
      ? incoming.id
      : current.id
  return {
    ...best,
    id,
    leagueKey: current.leagueKey,
    leagueName: current.leagueName,
    leagueBadge: best.leagueBadge ?? other.leagueBadge,
    homeBadge: best.homeBadge ?? other.homeBadge,
    awayBadge: best.awayBadge ?? other.awayBadge,
    sources: Array.from(new Set<MatchSource>([...current.sources, ...incoming.sources])),
  }
}

function findSame(list: CenterMatch[], candidate: CenterMatch): number {
  return list.findIndex(
    (match) =>
      Math.abs(Date.parse(match.start) - Date.parse(candidate.start)) <= SAME_MATCH_WINDOW_MS &&
      sameTeam(match.home, candidate.home) &&
      sameTeam(match.away, candidate.away),
  )
}

/* ------------------------------------------------------------------ */
/* Carga por liga                                                      */
/* ------------------------------------------------------------------ */

interface LeagueResult {
  matches: CenterMatch[]
  notes: FeedNote[]
}

interface LoadContext {
  sport: Sport
  weekStart: string
  range: { start: number; end: number }
  force: boolean
  now: number
  /** true si la liga se consulta a fondo (resultados en TheSportsDB). */
  deep: boolean
  /** true si el usuario eligió esta liga en el selector. */
  selected: boolean
  /** true si ESPN ya entregó marcadores para esta liga (no se usa /scores). */
  liveFeedOk?: boolean
}

function inRange(match: CenterMatch, range: { start: number; end: number }): boolean {
  const time = Date.parse(match.start)
  return time >= range.start && time < range.end
}

/*
 * /events deja de listar un partido en cuanto empieza. Para saber qué partidos
 * pueden estar en juego se recuerda la agenda ya vista (datos públicos, sin la
 * clave) en localStorage durante unos días.
 */
const SCHEDULE_STORAGE_KEY = 'pronosticador-pro:match-center:schedule:v1'
const SCHEDULE_KEEP_MS = 4 * DAY_MS

type ScheduleMemory = Record<string, Record<string, unknown>[]>

function readSchedule(): ScheduleMemory {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SCHEDULE_STORAGE_KEY) ?? '{}')
    return isRecord(parsed) ? (parsed as ScheduleMemory) : {}
  } catch {
    return {}
  }
}

/** Une la agenda nueva con la recordada y devuelve la lista combinada. */
function rememberSchedule(oddsKey: string, fresh: unknown[], now: number): unknown[] {
  const memory = readSchedule()
  const byId = new Map<string, Record<string, unknown>>()
  for (const raw of [...(memory[oddsKey] ?? []), ...fresh]) {
    if (!isRecord(raw)) continue
    const id = text(raw.id)
    const commence = Date.parse(text(raw.commence_time) ?? '')
    if (!id || Number.isNaN(commence) || commence < now - SCHEDULE_KEEP_MS) continue
    byId.set(id, {
      id,
      commence_time: raw.commence_time,
      home_team: raw.home_team,
      away_team: raw.away_team,
    })
  }
  memory[oddsKey] = [...byId.values()]
  try {
    localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(memory))
  } catch {
    // Sin persistencia: solo se pierde la detección de partidos ya empezados.
  }
  return memory[oddsKey]
}

function liveGameToMatch(league: Pick<LeagueOption, 'key' | 'name' | 'sport'>, game: LiveGame): CenterMatch {
  return {
    id: game.id,
    sport: league.sport,
    leagueKey: league.key,
    leagueName: league.name,
    leagueBadge: null,
    home: game.home,
    away: game.away,
    homeBadge: game.homeLogo,
    awayBadge: game.awayLogo,
    start: game.start,
    status: game.status,
    homeScore: game.homeScore,
    awayScore: game.awayScore,
    detail: game.detail,
    source: 'espn',
    sources: ['espn'],
    lastUpdate: new Date().toISOString(),
  }
}

/**
 * Marcadores de ESPN para la semana (un día por consulta, gratis). Para días
 * lejanos en el futuro basta la agenda de The Odds API.
 */
async function loadEspnLeague(
  league: LeagueOption,
  context: LoadContext,
): Promise<LeagueResult & { ok: boolean }> {
  const todayKey = bogotaDateKey(context.now)
  const horizon = addDays(todayKey, 1)
  // Ligas secundarias listadas por respaldo: solo de anteayer a mañana (la
  // jornada de "Hoy" y sus resultados recientes), salvo que se elijan.
  const light = league.espnFallback === 'light' && !context.selected
  const days = [...weekDays(context.weekStart), addDays(context.weekStart, 7)].filter((day) =>
    light ? day >= addDays(todayKey, -2) && day <= horizon : day <= horizon || !league.oddsKey || !oddsConfig(),
  )
  if (days.length === 0) return { matches: [], notes: [], ok: true }

  const results = await Promise.all(
    days.map((day) => fetchLiveDay(league.key, league.sport, day, todayKey, context.force)),
  )
  const ok = results.some((result) => result.ok)
  const matches = results
    .flatMap((result) => result.games)
    .map((game) => liveGameToMatch(league, game))
    .filter((match) => inRange(match, context.range))
  return {
    matches,
    ok,
    notes: [
      ok
        ? {
            id: `${league.key}:espn`,
            label: `${league.name} · marcador`,
            state: 'ok',
            message: 'Marcador de ESPN: se actualiza cada 30 s con partidos en juego.',
          }
        : {
            id: `${league.key}:espn`,
            label: `${league.name} · marcador`,
            state: 'error',
            message: 'ESPN no respondió: se usan The Odds API y TheSportsDB.',
          },
    ],
  }
}

async function loadOddsLeague(
  league: LeagueOption,
  context: LoadContext,
): Promise<LeagueResult> {
  const notes: FeedNote[] = []
  if (!league.oddsKey) return { matches: [], notes }

  const events = await oddsGet(
    `sports/${league.oddsKey}/events`,
    { dateFormat: 'iso' },
    TTL.events,
    context.force,
  )
  if (!events) {
    notes.push({
      id: `${league.key}:events`,
      label: `${league.name} · agenda`,
      state: 'error',
      message: 'The Odds API no respondió la agenda.',
    })
  }

  const schedule = rememberSchedule(
    league.oddsKey,
    Array.isArray(events?.data) ? events.data : [],
    context.now,
  )
  const matches = new Map<string, CenterMatch>()
  for (const raw of schedule) {
    const match = oddsEventToMatch(league, raw)
    if (match) matches.set(match.id, match)
  }

  // ¿Hace falta /scores? Solo si puede haber un partido en juego o si la
  // semana incluye días recientes sin otra fuente de resultados.
  const liveWindow = LIVE_WINDOW_MS[league.sport]
  const weekHasNow = context.range.start <= context.now && context.range.end > context.now
  const todayKey = bogotaDateKey(context.now)
  const maybeLive =
    weekHasNow &&
    ([...matches.values()].some((match) => {
      const start = Date.parse(match.start)
      return start <= context.now && start > context.now - liveWindow
    }) ||
      // Liga elegida sin agenda recordada de hoy: se consulta una vez (1 crédito).
      (context.selected &&
        ![...matches.values()].some(
          (match) => bogotaDateKey(match.start) === todayKey && Date.parse(match.start) <= context.now,
        ) &&
        events?.fromCache === false))
  const recentStart = context.now - ODDS_SCORES_DAYS * DAY_MS
  const weekHasRecentPast = context.range.start < context.now && context.range.end > recentStart
  // Fútbol con TheSportsDB ya tiene resultados gratis por jornada.
  const wantsResults =
    weekHasRecentPast && context.deep && (league.sport !== 'futbol' || !league.tsdbId)

  // Con marcador gratuito (ESPN) no se gastan créditos en /scores.
  if (context.liveFeedOk || (!maybeLive && !wantsResults)) {
    return { matches: [...matches.values()].filter((match) => inRange(match, context.range)), notes }
  }

  if (lastRemaining !== null && lastRemaining < MIN_CREDITS_FOR_SCORES) {
    notes.push({
      id: `${league.key}:scores`,
      label: `${league.name} · marcadores`,
      state: 'skipped',
      message: `Marcadores pausados: quedan ${lastRemaining} créditos en The Odds API.`,
    })
  } else {
    let failed = false
    let freshResults = false
    // Resultados de 3 días (2 créditos), guardados 20 min.
    if (wantsResults) {
      const results = await oddsGet(
        `sports/${league.oddsKey}/scores`,
        { dateFormat: 'iso', daysFrom: String(ODDS_SCORES_DAYS) },
        TTL.scores,
        context.force ? 'soft' : false,
      )
      if (results) {
        applyOddsScores(league, matches, results.data)
        freshResults = !results.fromCache
      } else failed = true
    }
    // Directo (1 crédito), guardado 3 min. Si los resultados se acaban de
    // pedir ya traen el estado en directo.
    if (maybeLive && !freshResults) {
      const live = await oddsGet(
        `sports/${league.oddsKey}/scores`,
        { dateFormat: 'iso' },
        TTL.scoresLive,
        context.force ? 'soft' : false,
      )
      if (live) applyOddsScores(league, matches, live.data)
      else failed = true
    }
    if (failed) {
      notes.push({
        id: `${league.key}:scores`,
        label: `${league.name} · marcadores`,
        state: 'error',
        message: 'The Odds API no respondió los marcadores.',
      })
    }
  }

  return { matches: [...matches.values()].filter((match) => inRange(match, context.range)), notes }
}

/** Jornadas de TheSportsDB que cubren la semana pedida. */
async function loadTsdbLeague(league: LeagueOption, context: LoadContext): Promise<LeagueResult> {
  const notes: FeedNote[] = []
  if (!league.tsdbId) return { matches: [], notes }

  const isPastWeek = context.range.end <= context.now
  const pastTtl = isPastWeek ? TTL.tsdbPast : TTL.tsdbRecent

  if (league.sport === 'baloncesto') {
    // NBA/EuroLeague no usan jornadas: se consulta día por día (máx. 3 por día
    // en el plan gratuito, por eso el resultado es parcial).
    // Con The Odds API los últimos 3 días ya vienen de /scores.
    const oddsCoverFrom = league.oddsKey && oddsConfig() ? context.now - ODDS_SCORES_DAYS * DAY_MS : Infinity
    const days: string[] = []
    for (let day = 0; day < 7; day += 1) {
      const key = addDays(context.weekStart, day)
      const dayStart = bogotaMidnight(key)
      if (dayStart > context.now || dayStart + DAY_MS > oddsCoverFrom) break
      days.push(key)
    }
    const found: CenterMatch[] = []
    let failed = 0
    for (const day of days) {
      // TheSportsDB fecha en UTC: la noche NBA de Colombia cae en el día siguiente.
      const utcDay = league.tsdbId === '4387' ? addDays(day, 1) : day
      const payload = await tsdbGet(
        `eventsday.php?d=${utcDay}&l=${league.tsdbId}`,
        bogotaMidnight(utcDay) + DAY_MS < context.now ? TTL.tsdbPast : TTL.tsdbRecent,
        context.force,
      )
      if (payload === null) failed += 1
      for (const raw of tsdbEvents(payload)) {
        const match = tsdbEventToMatch(league, raw)
        if (match && inRange(match, context.range) && findSame(found, match) < 0) found.push(match)
      }
    }
    if (days.length > 0) {
      notes.push({
        id: `${league.key}:tsdb`,
        label: `${league.name} · resultados`,
        state: failed > 0 ? 'error' : 'partial',
        message:
          failed > 0
            ? 'TheSportsDB no respondió algunos días.'
            : 'TheSportsDB gratuito entrega hasta 3 partidos por día: resultados parciales.',
      })
    }
    return { matches: found, notes }
  }

  const next = await tsdbGet(`eventsnextleague.php?id=${league.tsdbId}`, TTL.tsdbRecent, context.force)
  const nextEvent = tsdbEvents(next).find(isRecord)
  const round = nextEvent ? Number(nextEvent.intRound) : Number.NaN
  const season = nextEvent ? text(nextEvent.strSeason) : null
  if (!Number.isFinite(round) || round <= 0 || !season) {
    notes.push({
      id: `${league.key}:tsdb`,
      label: `${league.name} · resultados`,
      state: next === null ? 'error' : 'partial',
      message:
        next === null
          ? 'TheSportsDB no respondió.'
          : 'TheSportsDB no informa jornadas para esta competición.',
    })
    return { matches: [], notes }
  }

  // Semana actual → jornadas r-1 y r; otras semanas se desplazan.
  const currentWeek = weekRange(bogotaDateKey(context.now)).start
  const offset = Math.round((context.range.start - currentWeek) / (7 * DAY_MS))
  const rounds = [round - 1 + offset, round + offset].filter((value) => value > 0)

  const found: CenterMatch[] = []
  let failed = 0
  for (const value of rounds) {
    const payload = await tsdbGet(
      `eventsround.php?id=${league.tsdbId}&r=${value}&s=${encodeURIComponent(season)}`,
      pastTtl,
      context.force,
    )
    if (payload === null) failed += 1
    for (const raw of tsdbEvents(payload)) {
      const match = tsdbEventToMatch(league, raw)
      if (match && inRange(match, context.range) && findSame(found, match) < 0) found.push(match)
    }
  }
  notes.push({
    id: `${league.key}:tsdb`,
    label: `${league.name} · resultados`,
    state: failed === rounds.length ? 'error' : failed > 0 ? 'partial' : 'ok',
    message:
      failed === rounds.length
        ? 'TheSportsDB no respondió.'
        : `Jornadas ${rounds.join(' y ')} de TheSportsDB.`,
  })
  return { matches: found, notes }
}

/* ------------------------------------------------------------------ */
/* API pública                                                         */
/* ------------------------------------------------------------------ */

async function loadLeagueCatalog(
  sport: Sport,
  force: boolean,
): Promise<{ leagues: LeagueOption[]; note: FeedNote | null }> {
  if (!oddsConfig()) {
    return {
      leagues: buildLeagueOptions(sport, null),
      note: {
        id: 'odds:catalog',
        label: 'The Odds API',
        state: 'skipped',
        message:
          'Sin el intermediario de cuotas (/api/odds): agenda y marcador de ESPN y TheSportsDB, sin cuotas ni tenis.',
      },
    }
  }
  const sports = await oddsGet('sports', {}, TTL.sports, force)
  const rows = sports ? parseOddsSports(sports.data) : null
  if (!rows) {
    return {
      leagues: buildLeagueOptions(sport, null),
      note: {
        id: 'odds:catalog',
        label: 'The Odds API',
        state: 'error',
        message:
          'Catálogo de ligas de The Odds API no disponible (sin clave, sin créditos o límite 429): agenda y marcador de ESPN para todas las ligas que cubre, sin pedir cuotas.',
      },
    }
  }
  return { leagues: buildLeagueOptions(sport, rows), note: null }
}

/**
 * Margen por relojes desajustados: un feed puede marcar el saque inicial un
 * par de minutos antes de la hora oficial.
 */
const KICKOFF_TOLERANCE_MS = 5 * MIN

/** true si, según la hora de inicio real (UTC), el partido aún no empieza. */
export function notStartedYet(startIso: string, now = Date.now()): boolean {
  const start = Date.parse(startIso)
  return !Number.isNaN(start) && start > now + KICKOFF_TOLERANCE_MS
}

/**
 * Regla estricta de estado. "En vivo" y "Finalizado" exigen que la hora de
 * inicio ya haya pasado: si un feed marca en juego (o con marcador) un partido
 * que según su horario todavía no arranca, se muestra Pendiente con su hora y
 * sin marcador. Se comparan timestamps absolutos, no fechas locales.
 */
export function applyStatusRule(match: CenterMatch, now = Date.now()): CenterMatch {
  if (match.status === 'upcoming' || match.status === 'postponed') return match
  if (!notStartedYet(match.start, now)) return match
  return { ...match, status: 'upcoming', detail: null, homeScore: null, awayScore: null }
}

function sortMatches(matches: CenterMatch[]): CenterMatch[] {
  const now = Date.now()
  return matches
    .map((match) => applyStatusRule(match, now))
    .sort((a, b) => a.start.localeCompare(b.start) || a.home.localeCompare(b.home))
}

/**
 * Carga la semana por liga y va informando con `onUpdate` a medida que llegan
 * los feeds. Devuelve una función para cancelar las actualizaciones.
 */
export function loadMatchCenter(
  query: MatchCenterQuery,
  onUpdate: (snapshot: MatchCenterSnapshot) => void,
): () => void {
  let cancelled = false
  const force = query.force === true
  const range = weekRange(query.weekStart)

  const snapshot: MatchCenterSnapshot = {
    sport: query.sport,
    weekStart: query.weekStart,
    leagues: [],
    matches: [],
    feeds: [],
    loading: true,
    requestsRemaining: lastRemaining,
    hasOddsKey: oddsConfig() !== null,
    updatedAt: Date.now(),
  }

  const emit = () => {
    if (cancelled) return
    onUpdate({
      ...snapshot,
      matches: sortMatches(snapshot.matches),
      feeds: [...snapshot.feeds],
      requestsRemaining: lastRemaining,
      updatedAt: Date.now(),
    })
  }

  const addMatches = (incoming: CenterMatch[]) => {
    for (const match of incoming) {
      const index = findSame(snapshot.matches, match)
      if (index < 0) {
        snapshot.matches.push(match)
        continue
      }
      snapshot.matches[index] = combineMatches(snapshot.matches[index], match)
    }
  }

  const run = async () => {
    const { leagues, note } = await loadLeagueCatalog(query.sport, force)
    if (cancelled) return
    snapshot.leagues = leagues
    if (note) snapshot.feeds.push(note)
    if (leagues.length === 0) {
      snapshot.feeds.push({
        id: `${query.sport}:empty`,
        label: query.sport,
        state: 'partial',
        message:
          query.sport === 'tenis'
            ? 'No hay torneos de tenis activos en el feed esta semana.'
            : 'No hay ligas activas en los feeds.',
      })
    }
    emit()

    const selected =
      query.leagueKey === 'all' ? leagues : leagues.filter((league) => league.key === query.leagueKey)
    const now = Date.now()
    const coreKeys = new Set(
      [...SOCCER_CATALOG, ...BASKETBALL_CATALOG].filter((entry) => entry.core).map((entry) => entry.oddsKey),
    )
    const isDeep = (league: LeagueOption) =>
      query.leagueKey !== 'all' || league.oddsKey === null || coreKeys.has(league.oddsKey)

    // 1) Marcador gratuito (ESPN) + agenda de The Odds API (gratis). Si ESPN
    //    responde, no se gastan créditos en /scores para esa liga.
    const liveFeedOk = new Set<string>()
    for (const league of selected) {
      const context: LoadContext = { sport: query.sport, weekStart: query.weekStart, range, force, now, deep: isDeep(league), selected: query.leagueKey === league.key }
      const espn = hasLiveFeed(league.key) ? await loadEspnLeague(league, context) : null
      if (cancelled) return
      if (espn?.ok) liveFeedOk.add(league.key)
      const result = await loadOddsLeague(league, { ...context, liveFeedOk: espn?.ok === true })
      if (cancelled) return
      addMatches(result.matches)
      if (espn) {
        addMatches(espn.matches)
        snapshot.feeds.push(...espn.notes)
      }
      snapshot.feeds.push(...result.notes)
      emit()
    }

    // 2) Resultados y escudos de TheSportsDB (cola lenta del plan gratuito),
    //    solo donde ESPN no respondió.
    for (const league of selected) {
      if (!league.tsdbId || !isDeep(league) || liveFeedOk.has(league.key)) continue
      // Semanas futuras: la agenda de The Odds API ya alcanza.
      if (range.start > now && league.oddsKey && oddsConfig()) continue
      const context: LoadContext = { sport: query.sport, weekStart: query.weekStart, range, force, now, deep: true, selected: query.leagueKey === league.key }
      const result = await loadTsdbLeague(league, context)
      if (cancelled) return
      addMatches(result.matches)
      snapshot.feeds.push(...result.notes)
      emit()
    }

    snapshot.loading = false
    emit()
  }

  void run().catch(() => {
    snapshot.loading = false
    snapshot.feeds.push({
      id: 'match-center:error',
      label: 'Centro de partidos',
      state: 'error',
      message: 'No se pudo cargar la agenda.',
    })
    emit()
  })

  return () => {
    cancelled = true
  }
}

/* ------------------------------------------------------------------ */
/* Sudamérica: jornada de hoy y mañana                                 */
/* ------------------------------------------------------------------ */

export interface RegionLeagueWindow {
  key: string
  name: string
  country: SouthAmericaCountry
  /** Partidos por jugar o en juego hoy y mañana (hora de Colombia). */
  today: number
  tomorrow: number
  /** Próximo partido de la ventana, si hay. */
  next: { home: string; away: string; start: string } | null
  /** The Odds API tiene la liga activa (cuotas reales posibles). */
  oddsActive: boolean
  /** ESPN respondió (si no, no se puede afirmar que no hay partidos). */
  ok: boolean
}

/**
 * Partidos de Sudamérica hoy y mañana según ESPN (gratis, en caché), por
 * liga. Sirve para decir con claridad si hay jornada o si la liga está en
 * receso, en vez de dar la impresión de que un filtro oculta partidos.
 */
export async function fetchSouthAmericaWindow(
  leagues: LeagueOption[],
  now = Date.now(),
): Promise<RegionLeagueWindow[]> {
  const todayKey = bogotaDateKey(now)
  const tomorrowKey = addDays(todayKey, 1)
  const listed = new Map(leagues.map((league) => [league.key, league]))
  const entries = SOCCER_CATALOG.filter((entry) => entry.country)
  return Promise.all(
    entries.map(async (entry): Promise<RegionLeagueWindow> => {
      const key = (entry.oddsKey ?? entry.espnKey) as string
      // ESPN agrupa por día de EE. UU.: se pide también el día siguiente.
      const results = await Promise.all(
        [todayKey, tomorrowKey, addDays(todayKey, 2)].map((day) =>
          fetchLiveDay(key, 'futbol', day, todayKey),
        ),
      )
      const games = results
        .flatMap((result) => result.games)
        .filter((game) => {
          const day = bogotaDateKey(game.start)
          return (day === todayKey || day === tomorrowKey) && game.status !== 'finished' && game.status !== 'postponed'
        })
        .sort((a, b) => a.start.localeCompare(b.start))
      const unique = [...new Map(games.map((game) => [game.id, game])).values()]
      return {
        key,
        name: entry.name,
        country: entry.country as SouthAmericaCountry,
        today: unique.filter((game) => bogotaDateKey(game.start) === todayKey).length,
        tomorrow: unique.filter((game) => bogotaDateKey(game.start) === tomorrowKey).length,
        next: unique[0] ? { home: unique[0].home, away: unique[0].away, start: unique[0].start } : null,
        oddsActive: Boolean(listed.get(key)?.oddsKey),
        ok: results.some((result) => result.ok),
      }
    }),
  )
}

/* ------------------------------------------------------------------ */
/* Refresco rápido de marcadores en vivo                               */
/* ------------------------------------------------------------------ */

/** Minutos antes del inicio en que un partido ya se vigila. */
const KICKOFF_LEAD_MS = 10 * MIN

/** Partidos que pueden cambiar ahora: en juego o empezando. */
export function activeMatches(matches: CenterMatch[], now = Date.now()): CenterMatch[] {
  return matches.filter((match) => {
    if (match.status === 'live') return true
    if (match.status !== 'upcoming' && match.status !== 'unknown') return false
    const start = Date.parse(match.start)
    return start <= now + KICKOFF_LEAD_MS && start > now - LIVE_WINDOW_MS[match.sport]
  })
}

/**
 * Actualiza solo los partidos activos: ESPN (gratis, caché 25 s) y, en ligas
 * sin ESPN, The Odds API /scores (1 crédito, caché 3 min, con límite de cuota).
 * No vuelve a cargar la semana completa.
 */
export async function refreshLiveScores(
  snapshot: MatchCenterSnapshot,
  options: { force?: boolean } = {},
): Promise<MatchCenterSnapshot> {
  const now = Date.now()
  const active = activeMatches(snapshot.matches, now)
  if (active.length === 0) return snapshot

  const todayKey = bogotaDateKey(now)
  const byLeague = new Map<string, CenterMatch[]>()
  for (const match of active) byLeague.set(match.leagueKey, [...(byLeague.get(match.leagueKey) ?? []), match])

  let matches = [...snapshot.matches]
  const merge = (incoming: CenterMatch[]) => {
    for (const match of incoming) {
      const index = findSame(matches, match)
      if (index >= 0) matches[index] = combineMatches(matches[index], match)
    }
  }

  await Promise.all(
    [...byLeague.entries()].map(async ([leagueKey, leagueMatches]) => {
      const sample = leagueMatches[0]
      const league = { key: leagueKey, name: sample.leagueName, sport: sample.sport }
      if (hasLiveFeed(leagueKey)) {
        // Día de ESPN (EE. UU.): el del inicio y, si es de noche, el siguiente.
        const days = new Set<string>()
        for (const match of leagueMatches) {
          const day = bogotaDateKey(match.start)
          days.add(day)
          if (new Date(Date.parse(match.start) - 5 * 60 * MIN).getUTCHours() >= 19) days.add(addDays(day, 1))
        }
        const results = await Promise.all(
          [...days].map((day) => fetchLiveDay(leagueKey, sample.sport, day, todayKey, options.force)),
        )
        if (results.some((result) => result.ok)) {
          merge(results.flatMap((result) => result.games).map((game) => liveGameToMatch(league, game)))
          return
        }
      }
      // Sin ESPN: The Odds API /scores, cuidando los créditos.
      if (leagueKey.startsWith('tsdb:') || !oddsConfig()) return
      if (lastRemaining !== null && lastRemaining < MIN_CREDITS_FOR_SCORES) return
      const live = await oddsGet(
        `sports/${leagueKey}/scores`,
        { dateFormat: 'iso' },
        TTL.scoresLive,
        options.force ? 'soft' : false,
      )
      if (!live) return
      const option: LeagueOption = { ...league, group: 'Otras ligas', oddsKey: leagueKey, tsdbId: null }
      const byId = new Map(leagueMatches.filter((match) => match.id.startsWith('odds:')).map((match) => [match.id, match]))
      applyOddsScores(option, byId, live.data)
      merge([...byId.values()].filter((match) => match.source === 'odds_live'))
    }),
  )

  matches = sortMatches(matches)
  return { ...snapshot, matches, requestsRemaining: lastRemaining, updatedAt: Date.now() }
}

/* ------------------------------------------------------------------ */
/* Resultados finales para liquidar parleys                            */
/* ------------------------------------------------------------------ */

/** Duración mínima antes de buscar el resultado final. */
const MIN_MATCH_DURATION_MS: Record<Sport, number> = {
  futbol: 110 * MIN,
  baloncesto: 130 * MIN,
  tenis: 60 * MIN,
}
const SETTLE_MARKETS = SCORE_MARKETS
/** Marcador general de fútbol de ESPN (respaldo por fecha). */
const ESPN_ALL_SOCCER = 'espn:all'
/** Máximo de búsquedas en TheSportsDB por pasada (cola del plan gratuito). */
const MAX_TSDB_SEARCHES = 12

function seasonFor(iso: string): string {
  const date = new Date(iso)
  const year = date.getUTCFullYear()
  return date.getUTCMonth() >= 6 ? `${year}-${year + 1}` : `${year - 1}-${year}`
}

interface PendingLeg {
  key: string
  leg: ParleyLeg
  /** ligaKey de la pata o deducida de la competición (patas antiguas). */
  leagueKey: string | null
  home: string
  away: string
  start: number
}

/**
 * Mismo partido: los dos equipos (nombres normalizados: sin tildes, sin
 * CD/FC/SC…, local y visitante en cualquier orden) y la misma hora o, si el
 * feed movió la hora, el mismo día en Colombia.
 */
function matchesPending(pending: PendingLeg, home: string, away: string, start: number): boolean {
  return (
    (Math.abs(start - pending.start) <= SAME_MATCH_WINDOW_MS ||
      (!Number.isNaN(start) && bogotaDateKey(start) === bogotaDateKey(pending.start))) &&
    ((sameTeamName(home, pending.home) && sameTeamName(away, pending.away)) ||
      (sameTeamName(home, pending.away) && sameTeamName(away, pending.home)))
  )
}

/**
 * Estado y marcador de ESPN (gratis) para cada partido: primera opción para
 * mostrar el estado de las patas y para liquidar.
 */
async function espnStates(
  pending: PendingLeg[],
  states: Map<string, LegMatchState>,
  found: Map<string, FinalScore>,
  force: boolean,
) {
  const todayKey = bogotaDateKey(Date.now())
  await Promise.all(
    pending.map(async (item) => {
      const day = bogotaDateKey(item.start)
      const lookup = async (leagueKey: string) => {
        const results = await Promise.all(
          [day, addDays(day, 1)].map((value) => fetchLiveDay(leagueKey, item.leg.sport, value, todayKey, force)),
        )
        return results
          .flatMap((result) => result.games)
          .find((candidate) => matchesPending(item, candidate.home, candidate.away, Date.parse(candidate.start)))
      }
      let game = item.leagueKey && hasLiveFeed(item.leagueKey) ? await lookup(item.leagueKey) : undefined
      // Liga desconocida (p. ej. competición de API-Sports) o partido que no
      // está en esa liga (copa, otra fase): se busca por fecha y equipos en
      // el marcador general de fútbol de ESPN.
      if (!game && item.leg.sport === 'futbol') game = await lookup(ESPN_ALL_SOCCER)
      if (!game) return
      if (notStartedYet(game.start) && game.status !== 'postponed') {
        states.set(item.key, {
          status: 'upcoming',
          home: game.home,
          away: game.away,
          homeScore: null,
          awayScore: null,
          detail: null,
          source: 'ESPN',
        })
        return
      }
      states.set(item.key, {
        status: game.status,
        home: game.home,
        away: game.away,
        homeScore: game.homeScore,
        awayScore: game.awayScore,
        detail: game.detail,
        source: 'ESPN',
      })
      if (game.status === 'finished' && game.homeScore !== null && game.awayScore !== null) {
        found.set(item.key, {
          home: game.home,
          away: game.away,
          homeScore: game.homeScore,
          awayScore: game.awayScore,
          source: 'ESPN',
        })
      }
    }),
  )
}

/** Marcadores finales de The Odds API (/scores con daysFrom=3, en caché 20 min). */
async function oddsFinals(pending: PendingLeg[], found: Map<string, FinalScore>) {
  const now = Date.now()
  const byLeague = new Map<string, PendingLeg[]>()
  for (const item of pending) {
    const leagueKey = item.leagueKey
    if (!leagueKey || leagueKey.startsWith('tsdb:') || leagueKey.startsWith('espn:') || found.has(item.key)) continue
    if (item.start < now - ODDS_SCORES_DAYS * DAY_MS) continue
    byLeague.set(leagueKey, [...(byLeague.get(leagueKey) ?? []), item])
  }

  for (const [leagueKey, items] of byLeague) {
    if (lastRemaining !== null && lastRemaining < MIN_CREDITS_FOR_SCORES) return
    const response = await oddsGet(
      `sports/${leagueKey}/scores`,
      { dateFormat: 'iso', daysFrom: String(ODDS_SCORES_DAYS) },
      TTL.scores,
      false,
    )
    if (!response || !Array.isArray(response.data)) continue
    for (const raw of response.data) {
      if (!isRecord(raw) || raw.completed !== true || !Array.isArray(raw.scores)) continue
      const id = text(raw.id)
      const home = text(raw.home_team)
      const away = text(raw.away_team)
      const start = Date.parse(text(raw.commence_time) ?? '')
      if (!home || !away || Number.isNaN(start)) continue
      const rows = raw.scores.filter(isRecord)
      const homeScore = score(rows.find((row) => text(row.name) === home)?.score)
      const awayScore = score(rows.find((row) => text(row.name) === away)?.score)
      if (homeScore === null || awayScore === null) continue
      for (const item of items) {
        if (found.has(item.key)) continue
        if ((item.leg.eventoId && item.leg.eventoId === id) || matchesPending(item, home, away, start)) {
          found.set(item.key, { home, away, homeScore, awayScore, source: 'The Odds API' })
        }
      }
    }
  }
}

/** Máximo de consultas de resultado a API-Sports por pasada (cuidan el cupo diario). */
const MAX_APISPORTS_RESULTS = 6

/** Id de API-Sports de la pata (eventoId "apisports-f-123" / "apisports-b-456"). */
export function apiSportsResultId(leg: ParleyLeg): { sport: 'futbol' | 'baloncesto'; id: string } | null {
  const found = /^apisports-(f|b)-(\d{1,10})$/.exec(leg.eventoId ?? '')
  if (!found) return null
  return { sport: found[1] === 'f' ? 'futbol' : 'baloncesto', id: found[2] }
}

/**
 * Resultado por id de partido en API-Sports (vía Worker, con caché de 30
 * días para finales). Respeta el cupo: el Worker responde 409 si queda poco
 * y, ante 429, la app ya está en pausa (solo caché).
 */
async function apiSportsFinals(
  pending: PendingLeg[],
  found: Map<string, FinalScore>,
  states: Map<string, LegMatchState>,
) {
  if (!oddsProxyEnabled()) return
  let calls = 0
  for (const item of pending) {
    if (found.has(item.key)) continue
    const ref = apiSportsResultId(item.leg)
    if (!ref || ref.sport !== (item.leg.sport === 'baloncesto' ? 'baloncesto' : 'futbol')) continue
    if (calls >= MAX_APISPORTS_RESULTS) return
    calls += 1
    let data: unknown
    try {
      data = (await oddsProxyGet('apisports/result', { sport: ref.sport, id: ref.id })).data
    } catch {
      continue // Sin clave, sin cupo, 429 o sin datos: sigue el siguiente respaldo.
    }
    if (!isRecord(data)) continue
    const home = text(data.home)
    const away = text(data.away)
    const status = text(data.status)
    const homeScore = score(data.homeScore)
    const awayScore = score(data.awayScore)
    if (!home || !away) continue
    // Mismo id: basta con que los equipos coincidan (sin exigir la hora).
    const sameTeams =
      (sameTeamName(home, item.home) && sameTeamName(away, item.away)) ||
      (sameTeamName(home, item.away) && sameTeamName(away, item.home))
    if (!sameTeams) continue
    if (status === 'finished' && homeScore !== null && awayScore !== null) {
      found.set(item.key, { home, away, homeScore, awayScore, source: 'API-Sports' })
    } else if ((status === 'live' || status === 'postponed') && !states.has(item.key)) {
      states.set(item.key, {
        status,
        home,
        away,
        homeScore: status === 'live' ? homeScore : null,
        awayScore: status === 'live' ? awayScore : null,
        detail: null,
        source: 'API-Sports',
      })
    }
  }
}

/* Caché local de marcadores finales confirmados (no cambian): evita que una
 * pata ya resuelta vuelva a "Sin confirmar" por un 429 o un feed lento. */
const FINALS_STORAGE_KEY = 'ganaplay-finals-v1'
const FINALS_MAX = 400
const FINALS_TTL_MS = 45 * DAY_MS

type StoredFinal = FinalScore & { at: number }

function readStoredFinals(): Record<string, StoredFinal> {
  try {
    const raw = window.localStorage.getItem(FINALS_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return isRecord(parsed) ? (parsed as Record<string, StoredFinal>) : {}
  } catch {
    return {}
  }
}

function storeFinals(finals: ReadonlyMap<string, FinalScore>) {
  if (finals.size === 0) return
  try {
    const now = Date.now()
    const stored = readStoredFinals()
    for (const [key, final] of finals) stored[key] = { ...final, at: stored[key]?.at ?? now }
    const entries = Object.entries(stored)
      .filter(([, value]) => isRecord(value) && now - Number(value.at) < FINALS_TTL_MS)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, FINALS_MAX)
    window.localStorage.setItem(FINALS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Sin almacenamiento: se vuelve a consultar la próxima vez.
  }
}

/** Marcador final guardado en este dispositivo para un partido (legMatchKey). */
export function storedFinal(key: string): FinalScore | null {
  const value = readStoredFinals()[key]
  if (!value || typeof value.homeScore !== 'number' || typeof value.awayScore !== 'number') return null
  return { home: value.home, away: value.away, homeScore: value.homeScore, awayScore: value.awayScore, source: value.source }
}

/** Respaldo: búsqueda del partido en TheSportsDB (resultados de cualquier fecha). */
async function sportsDbFinals(pending: PendingLeg[], found: Map<string, FinalScore>) {
  let searches = 0
  for (const item of pending) {
    if (found.has(item.key) || item.leg.sport === 'tenis') continue
    if (searches >= MAX_TSDB_SEARCHES) return
    const query = `${item.home} vs ${item.away}`.replace(/\s+/g, '_')
    const season = seasonFor(item.leg.inicio as string)
    for (const path of [
      `searchevents.php?e=${encodeURIComponent(query)}&s=${season}`,
      `searchevents.php?e=${encodeURIComponent(query)}`,
    ]) {
      searches += 1
      const payload = await tsdbGet(path, TTL.tsdbRecent, false)
      const events = isRecord(payload) && Array.isArray(payload.event) ? payload.event : tsdbEvents(payload)
      const hit = events.filter(isRecord).find((raw) => {
        const status = (text(raw.strStatus) ?? '').toUpperCase()
        const home = text(raw.strHomeTeam)
        const away = text(raw.strAwayTeam)
        const stamp = text(raw.strTimestamp)
        const start = stamp ? Date.parse(/[zZ]$/.test(stamp) ? stamp : `${stamp}Z`) : Number.NaN
        return (
          TSDB_FINISHED.has(status) &&
          home !== null &&
          away !== null &&
          !Number.isNaN(start) &&
          score(raw.intHomeScore) !== null &&
          score(raw.intAwayScore) !== null &&
          matchesPending(item, home, away, start)
        )
      })
      if (hit) {
        found.set(item.key, {
          home: text(hit.strHomeTeam) as string,
          away: text(hit.strAwayTeam) as string,
          homeScore: score(hit.intHomeScore) as number,
          awayScore: score(hit.intAwayScore) as number,
          source: 'TheSportsDB',
        })
        break
      }
    }
  }
}

/** Estado del partido de una pata, sincronizado con los marcadores. */
export interface LegMatchState {
  status: MatchStatus
  home: string
  away: string
  homeScore: number | null
  awayScore: number | null
  /** Minuto, cuarto o "Descanso" si el feed lo informa. */
  detail: string | null
  source: string
}

export interface LegStatesResult {
  /** Estado de cada partido, indexado con legMatchKey. */
  states: Map<string, LegMatchState>
  /** Solo marcadores FINALES confirmados (para liquidar). */
  finals: Map<string, FinalScore>
}

/** Un marcador final confirmado manda sobre cualquier otro estado. */
function markFinished(
  list: PendingLeg[],
  states: Map<string, LegMatchState>,
  finals: Map<string, FinalScore>,
) {
  for (const item of list) {
    const final = finals.get(item.key)
    if (!final) continue
    states.set(item.key, {
      status: 'finished',
      home: final.home,
      away: final.away,
      homeScore: final.homeScore,
      awayScore: final.awayScore,
      detail: null,
      source: final.source,
    })
  }
}

/**
 * Estado actual (próximo, en juego, finalizado) y marcadores finales de los
 * partidos de las patas. ESPN primero (gratis); para resultados finales que
 * falten: The Odds API (ligas sin ESPN, caché 20 min) y TheSportsDB.
 * Nunca se inventa: un partido sin dato confiable queda "Sin confirmar".
 */
export async function fetchLegStates(
  legs: ParleyLeg[],
  options: {
    force?: boolean
    /** Resultados parciales (fase rápida ESPN) antes de los respaldos lentos. */
    onProgress?: (partial: LegStatesResult) => void
  } = {},
): Promise<LegStatesResult> {
  const now = Date.now()
  const states = new Map<string, LegMatchState>()
  const finals = new Map<string, FinalScore>()
  const pending = new Map<string, PendingLeg>()

  for (const leg of legs) {
    if (!isSettleableLeg(leg)) continue
    const key = legMatchKey(leg)
    const sides = parseEvent(leg.event)
    const start = Date.parse(leg.inicio as string)
    if (!key || !sides || Number.isNaN(start) || pending.has(key) || states.has(key)) continue
    if (start > now) {
      states.set(key, {
        status: 'upcoming',
        home: sides.home,
        away: sides.away,
        homeScore: null,
        awayScore: null,
        detail: null,
        source: 'Horario',
      })
      continue
    }
    pending.set(key, {
      key,
      leg,
      leagueKey: leg.ligaKey ?? inferLeagueKey(leg.competition),
      home: sides.home,
      away: sides.away,
      start,
    })
  }
  // Finales ya confirmados en este dispositivo: no se vuelven a consultar.
  for (const key of [...pending.keys()]) {
    const final = storedFinal(key)
    if (!final) continue
    finals.set(key, final)
    states.set(key, { status: 'finished', home: final.home, away: final.away, homeScore: final.homeScore, awayScore: final.awayScore, detail: null, source: final.source })
    pending.delete(key)
  }
  if (pending.size === 0) return { states, finals }

  const list = [...pending.values()]
  await espnStates(list, states, finals, options.force === true)
  markFinished(list, states, finals)
  options.onProgress?.({ states: new Map(states), finals: new Map(finals) })

  // Resultados finales que ESPN no dio: solo partidos que ya debieron terminar
  // y con mercados que se deciden por marcador.
  const needFinals = list.filter(
    (item) =>
      !finals.has(item.key) &&
      states.get(item.key)?.status !== 'live' &&
      SETTLE_MARKETS.has(item.leg.market) &&
      item.start + MIN_MATCH_DURATION_MS[item.leg.sport] <= now,
  )
  await apiSportsFinals(needFinals, finals, states)
  await oddsFinals(needFinals, finals)
  await sportsDbFinals(needFinals, finals)
  storeFinals(new Map([...finals].filter(([key]) => pending.has(key))))

  markFinished(list, states, finals)
  for (const item of list) {
    if (states.has(item.key)) continue
    states.set(item.key, {
      status: 'unknown',
      home: item.home,
      away: item.away,
      homeScore: null,
      awayScore: null,
      detail: null,
      source: 'Sin feed',
    })
  }
  return { states, finals }
}

/* ------------------------------------------------------------------ */
/* Patas guardadas por versiones antiguas (sin hora ni liga)           */
/* ------------------------------------------------------------------ */

/** Hora y liga reales recuperadas para una pata antigua (clave: parleyId|legId). */
export interface LegBackfill {
  inicio: string
  ligaKey: string
}

/** Cuándo se creó un parley, a partir de su id (generated-<base36> / custom-<ms>). */
export function parleyCreatedAt(id: string): number | null {
  const generated = /^generated-([0-9a-z]+)-/.exec(id)
  const value = generated ? Number.parseInt(generated[1], 36) : Number(/^custom-(\d+)$/.exec(id)?.[1])
  // Entre 2020 y dentro de un año: descarta ids que no son marcas de tiempo.
  return Number.isFinite(value) && value > 1_577_836_800_000 && value < Date.now() + 365 * DAY_MS
    ? value
    : null
}

/** Pata con cuota real guardada sin hora de inicio (versiones anteriores). */
export function isLegacyRealLeg(leg: ParleyLeg): boolean {
  return leg.esDatoReal && !leg.cuotaManual && !leg.inicio && parseEvent(leg.event) !== null
}

/** Margen antes de la creación del parley: el partido pudo empezar poco antes. */
const LEGACY_LOOKBEHIND_MS = 6 * 60 * MIN
/** Sin fecha de creación: se revisan los últimos días. */
const LEGACY_FALLBACK_DAYS = 4
/** Un parley se arma con partidos de la próxima semana como mucho. */
const LEGACY_LOOKAHEAD_DAYS = 7

/**
 * Recupera la hora real de inicio (y la liga) de patas antiguas guardadas sin
 * ella, buscando el partido en el calendario de ESPN. Solo se acepta un
 * partido con los dos equipos y en la ventana en que se creó el parley; si no
 * hay uno claro, la pata se deja como estaba (nunca se inventa).
 */
export async function resolveLegacyLegs(parleys: Parley[]): Promise<Map<string, LegBackfill>> {
  const backfill = new Map<string, LegBackfill>()
  const now = Date.now()
  const todayKey = bogotaDateKey(now)
  const lastDay = addDays(todayKey, 1)

  const jobs: Promise<void>[] = []
  for (const parley of parleys) {
    const createdAt = parleyCreatedAt(parley.id)
    const from = createdAt !== null ? createdAt - LEGACY_LOOKBEHIND_MS : now - LEGACY_FALLBACK_DAYS * DAY_MS
    const until = createdAt !== null ? createdAt + LEGACY_LOOKAHEAD_DAYS * DAY_MS : now + DAY_MS
    for (const leg of parley.legs) {
      if (!isLegacyRealLeg(leg)) continue
      const leagueKey = leg.ligaKey ?? inferLeagueKey(leg.competition)
      const sides = parseEvent(leg.event)
      if (!leagueKey || !hasLiveFeed(leagueKey) || !sides) continue

      const days: string[] = []
      for (let day = bogotaDateKey(from); day <= lastDay && day <= bogotaDateKey(until); day = addDays(day, 1)) {
        days.push(day)
      }
      jobs.push(
        (async () => {
          const results = await Promise.all(
            days.map((day) => fetchLiveDay(leagueKey, leg.sport, day, todayKey)),
          )
          const candidates = results
            .flatMap((result) => result.games)
            .filter((game) => {
              const start = Date.parse(game.start)
              return (
                start >= from &&
                start <= until &&
                ((sameTeamName(game.home, sides.home) && sameTeamName(game.away, sides.away)) ||
                  (sameTeamName(game.home, sides.away) && sameTeamName(game.away, sides.home)))
              )
            })
            .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
          // El primer partido entre ambos tras crear el parley es el apostado.
          const game = candidates[0]
          if (game) backfill.set(`${parley.id}|${leg.id}`, { inicio: game.start, ligaKey: leagueKey })
        })(),
      )
    }
  }
  await Promise.all(jobs)
  return backfill
}

export const MATCH_STATUS_LABEL: Record<MatchStatus, string> = {
  live: 'En vivo',
  finished: 'Finalizado',
  upcoming: 'Pendiente',
  postponed: 'Aplazado',
  unknown: 'Sin confirmar',
}
