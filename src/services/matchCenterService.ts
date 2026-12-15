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

import type { ParleyLeg, Sport } from '../types'
import {
  isSettleableLeg,
  legMatchKey,
  sameTeamName,
  type FinalScore,
} from '../utils/parleySettlement'
import { parseEvent } from '../utils/matches'
import { normalizeText } from '../utils/format'
import { DAY_MS, addDays, bogotaDateKey, bogotaMidnight, weekRange } from '../utils/week'
import { sportsDbGet } from './sportsDbClient'

/* ------------------------------------------------------------------ */
/* Tipos públicos                                                      */
/* ------------------------------------------------------------------ */

export type MatchStatus = 'live' | 'finished' | 'upcoming' | 'postponed' | 'unknown'

/**
 * - `odds_live`: marcador o estado confirmado por The Odds API /scores.
 * - `odds_agenda`: horario de The Odds API /events (sin marcador).
 * - `sportsdb`: agenda/resultados de TheSportsDB.
 */
export type MatchSource = 'odds_live' | 'odds_agenda' | 'sportsdb'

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
}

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
  { oddsKey: 'soccer_conmebol_copa_libertadores', tsdbId: null, name: 'Copa Libertadores', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_conmebol_copa_sudamericana', tsdbId: null, name: 'Copa Sudamericana', group: 'Selecciones y torneos' },
  { oddsKey: 'soccer_spain_copa_del_rey', tsdbId: null, name: 'Copa del Rey', group: 'Copas nacionales' },
  { oddsKey: 'soccer_italy_coppa_italia', tsdbId: null, name: 'Coppa Italia', group: 'Copas nacionales' },
  { oddsKey: 'soccer_germany_dfb_pokal', tsdbId: null, name: 'DFB-Pokal', group: 'Copas nacionales' },
  { oddsKey: 'soccer_france_coupe_de_france', tsdbId: null, name: 'Coupe de France', group: 'Copas nacionales' },
  { oddsKey: 'soccer_england_efl_cup', tsdbId: null, name: 'EFL Cup', group: 'Copas nacionales' },
  { oddsKey: 'soccer_portugal_primeira_liga', tsdbId: '4344', name: 'Primeira Liga', group: 'Otras ligas' },
  { oddsKey: 'soccer_netherlands_eredivisie', tsdbId: '4337', name: 'Eredivisie', group: 'Otras ligas' },
  { oddsKey: 'soccer_efl_champ', tsdbId: null, name: 'Championship', group: 'Otras ligas' },
  { oddsKey: 'soccer_usa_mls', tsdbId: '4346', name: 'MLS', group: 'Otras ligas' },
  { oddsKey: 'soccer_brazil_campeonato', tsdbId: null, name: 'Brasileirão', group: 'Otras ligas' },
  { oddsKey: 'soccer_argentina_primera_division', tsdbId: null, name: 'Liga Profesional Argentina', group: 'Otras ligas' },
  { oddsKey: 'soccer_mexico_ligamx', tsdbId: null, name: 'Liga MX', group: 'Otras ligas' },
]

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
const LIVE_WINDOW_MS: Record<Sport, number> = {
  futbol: 2.5 * 60 * MIN,
  baloncesto: 3 * 60 * MIN,
  tenis: 5 * 60 * MIN,
}
const ODDS_SCORES_DAYS = 3
const REQUEST_TIMEOUT_MS = 8000
const SAME_MATCH_WINDOW_MS = 18 * 60 * MIN

interface CacheEntry {
  at: number
  ttl: number
  data: unknown
}

function readCache(key: string, allowStale = false): unknown | undefined {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return undefined
    const entry = JSON.parse(raw) as CacheEntry
    if (!allowStale && Date.now() - entry.at > entry.ttl) return undefined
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

function oddsConfig(): { apiKey: string; apiUrl: string } | null {
  const apiKey = (import.meta.env.VITE_SPORTS_API_KEY ?? '').trim()
  const apiUrl = (import.meta.env.VITE_SPORTS_API_URL ?? '').trim().replace(/\/+$/, '')
  if (!apiKey || !apiUrl || !/the-odds-api\.com/i.test(apiUrl)) return null
  return { apiKey, apiUrl }
}

let lastRemaining: number | null = null

async function oddsGet(
  path: string,
  params: Record<string, string>,
  ttl: number,
  force: boolean,
): Promise<{ data: unknown; fromCache: boolean } | null> {
  const config = oddsConfig()
  if (!config) return null
  const query = new URLSearchParams(params)
  const cacheKey = `odds:${path}?${query.toString()}`
  if (!force) {
    const cached = readCache(cacheKey)
    if (cached !== undefined) return { data: cached, fromCache: true }
  }

  const url = new URL(`${config.apiUrl}/${path}`)
  query.forEach((value, key) => url.searchParams.set(key, value))
  url.searchParams.set('apiKey', config.apiKey)

  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal })
    const remaining = Number(response.headers.get('x-requests-remaining'))
    if (response.headers.has('x-requests-remaining') && Number.isFinite(remaining)) {
      lastRemaining = remaining
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as unknown
    writeCache(cacheKey, data, ttl)
    return { data, fromCache: false }
  } catch {
    // Si falla, se usa lo último guardado aunque esté vencido.
    const stale = readCache(cacheKey, true)
    return stale === undefined ? null : { data: stale, fromCache: true }
  } finally {
    window.clearTimeout(timeout)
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

const NAME_NOISE = /\b(fc|cf|sc|ac|afc|sv|ssc|as|cd|ud|rc|club|de|the|and|&)\b/g

function teamKey(name: string): string {
  return normalizeText(name).replace(/[^a-z0-9 ]/g, ' ').replace(NAME_NOISE, ' ').replace(/\s+/g, ' ').trim()
}

export function sameTeam(a: string, b: string): boolean {
  const left = teamKey(a)
  const right = teamKey(b)
  if (!left || !right) return false
  if (left === right || left.includes(right) || right.includes(left)) return true
  const leftWords = left.split(' ').filter((word) => word.length > 3)
  const rightWords = new Set(right.split(' ').filter((word) => word.length > 3))
  return leftWords.some((word) => rightWords.has(word))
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
    // Sin catálogo de The Odds API: solo ligas con TheSportsDB.
    const ids = new Set(SPORTSDB_ONLY[sport])
    return [...SOCCER_CATALOG, ...BASKETBALL_CATALOG]
      .filter((entry) => entry.tsdbId && ids.has(entry.tsdbId))
      .map((entry) => ({
        key: `tsdb:${entry.tsdbId}`,
        sport,
        name: entry.name,
        group: entry.group,
        oddsKey: null,
        tsdbId: entry.tsdbId,
      }))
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
  return catalog
    .filter((entry) => entry.oddsKey && activeKeys.has(entry.oddsKey))
    .map((entry) => ({
      key: entry.oddsKey as string,
      sport,
      name: entry.name,
      group: entry.group,
      oddsKey: entry.oddsKey,
      tsdbId: entry.tsdbId,
    }))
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

/** Combina un partido de TheSportsDB con el mismo partido de The Odds API. */
function mergeMatch(odds: CenterMatch, tsdb: CenterMatch): CenterMatch {
  const oddsHasScore = odds.source === 'odds_live'
  const useTsdbState =
    !oddsHasScore ||
    (tsdb.status === 'finished' && odds.status !== 'finished') ||
    (tsdb.status === 'live' && tsdb.detail !== null && odds.status === 'live')
  const merged: CenterMatch = {
    ...odds,
    leagueBadge: tsdb.leagueBadge ?? odds.leagueBadge,
    homeBadge: tsdb.homeBadge,
    awayBadge: tsdb.awayBadge,
    sources: Array.from(new Set<MatchSource>([...odds.sources, 'sportsdb'])),
  }
  if (useTsdbState && tsdb.status !== 'unknown') {
    merged.status = tsdb.status
    merged.detail = tsdb.detail
    merged.homeScore = tsdb.homeScore
    merged.awayScore = tsdb.awayScore
    if (tsdb.status !== 'upcoming') merged.source = oddsHasScore ? odds.source : 'sportsdb'
  }
  return merged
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

  if (!maybeLive && !wantsResults) {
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
        context.force,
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
        context.force,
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
          'Sin VITE_SPORTS_API_KEY: la agenda sale solo de TheSportsDB (sin tenis ni marcador en directo).',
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
        message: 'No respondió el catálogo de ligas: se usa solo TheSportsDB.',
      },
    }
  }
  return { leagues: buildLeagueOptions(sport, rows), note: null }
}

function sortMatches(matches: CenterMatch[]): CenterMatch[] {
  return [...matches].sort((a, b) => a.start.localeCompare(b.start) || a.home.localeCompare(b.home))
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
      const current = snapshot.matches[index]
      if (match.source === 'sportsdb' && current.source !== 'sportsdb') {
        snapshot.matches[index] = mergeMatch(current, match)
      } else if (current.source === 'sportsdb' && match.source !== 'sportsdb') {
        snapshot.matches[index] = mergeMatch(match, current)
      }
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

    // 1) Agenda de The Odds API (gratis) para todas las ligas.
    for (const league of selected) {
      const context: LoadContext = { sport: query.sport, weekStart: query.weekStart, range, force, now, deep: isDeep(league), selected: query.leagueKey === league.key }
      const result = await loadOddsLeague(league, context)
      if (cancelled) return
      addMatches(result.matches)
      snapshot.feeds.push(...result.notes)
      emit()
    }

    // 2) Resultados y escudos de TheSportsDB (cola lenta del plan gratuito).
    for (const league of selected) {
      if (!league.tsdbId || !isDeep(league)) continue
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
/* Resultados finales para liquidar parleys                            */
/* ------------------------------------------------------------------ */

/** Duración mínima antes de buscar el resultado final. */
const MIN_MATCH_DURATION_MS: Record<Sport, number> = {
  futbol: 110 * MIN,
  baloncesto: 130 * MIN,
  tenis: 60 * MIN,
}
const SETTLE_MARKETS = new Set<ParleyLeg['market']>(['Gana', 'Gana o Empata', 'Ambos Marcan', 'Goles'])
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
  home: string
  away: string
  start: number
}

function matchesPending(pending: PendingLeg, home: string, away: string, start: number): boolean {
  return (
    Math.abs(start - pending.start) <= SAME_MATCH_WINDOW_MS &&
    ((sameTeamName(home, pending.home) && sameTeamName(away, pending.away)) ||
      (sameTeamName(home, pending.away) && sameTeamName(away, pending.home)))
  )
}

/** Marcadores finales de The Odds API (/scores con daysFrom=3, en caché 20 min). */
async function oddsFinals(pending: PendingLeg[], found: Map<string, FinalScore>) {
  const now = Date.now()
  const byLeague = new Map<string, PendingLeg[]>()
  for (const item of pending) {
    const leagueKey = item.leg.ligaKey
    if (!leagueKey || leagueKey.startsWith('tsdb:')) continue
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

/**
 * Marcadores FINALES confirmados para las patas indicadas, indexados con
 * legMatchKey. Solo consulta partidos reales que ya debieron terminar y cuyos
 * mercados se deciden con el marcador. Un partido sin final confirmado no
 * aparece en el resultado.
 */
export async function fetchFinalScores(legs: ParleyLeg[]): Promise<Map<string, FinalScore>> {
  const now = Date.now()
  const pending = new Map<string, PendingLeg>()
  for (const leg of legs) {
    if (!isSettleableLeg(leg) || !SETTLE_MARKETS.has(leg.market)) continue
    const key = legMatchKey(leg)
    const sides = parseEvent(leg.event)
    const start = Date.parse(leg.inicio as string)
    if (!key || !sides || Number.isNaN(start) || pending.has(key)) continue
    if (start + MIN_MATCH_DURATION_MS[leg.sport] > now) continue
    pending.set(key, { key, leg, home: sides.home, away: sides.away, start })
  }

  const found = new Map<string, FinalScore>()
  if (pending.size === 0) return found
  const list = [...pending.values()]
  await oddsFinals(list, found)
  await sportsDbFinals(list, found)
  return found
}

export const MATCH_STATUS_LABEL: Record<MatchStatus, string> = {
  live: 'En directo',
  finished: 'Finalizado',
  upcoming: 'Próximo',
  postponed: 'Aplazado',
  unknown: 'Sin confirmar',
}
