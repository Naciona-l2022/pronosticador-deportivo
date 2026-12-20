/**
 * Ficha del partido: datos públicos del "summary" de ESPN (gratis, sin clave
 * y sin gastar créditos de The Odds API ni de API-Sports).
 *
 * Entrega, cuando ESPN los publica: estadio, récord, racha de los últimos 5,
 * posición en la tabla, alineaciones (se publican ~1 h antes), bajas (NBA) y
 * las cuotas de DraftKings que ESPN muestra (1X2 / moneyline, total y
 * hándicap). Si un dato no viene, no se muestra: nada se inventa.
 */

import type { Market, ParleyLeg, Sport } from '../types'
import { americanToDecimal } from '../utils/matchModel'
import { sameTeamName } from '../utils/parleySettlement'
import { addDays, bogotaDateKey } from '../utils/week'
import { espnPath, fetchLiveDay, inferLeagueKey } from './liveScoreService'
import type { CenterMatch, MatchStatus } from './matchCenterService'
import { parseEvent } from '../utils/matches'

const API_BASE = 'https://site.api.espn.com/apis/site/v2/sports'
const REQUEST_TIMEOUT_MS = 9000
const LIVE_TTL_MS = 30 * 1000
const TTL_MS = 5 * 60 * 1000
/** Diferencia máxima de hora para dar por bueno el mismo partido en ESPN. */
const SAME_GAME_MS = 8 * 60 * 60 * 1000

/** Partido de la ficha: del Centro de partidos o de una selección. */
export interface MatchRef {
  key: string
  sport: Sport
  leagueKey: string | null
  leagueName: string
  home: string
  away: string
  homeBadge: string | null
  awayBadge: string | null
  /** Inicio en ISO (UTC). */
  start: string
  status: MatchStatus
  homeScore: number | null
  awayScore: number | null
  detail: string | null
  /** Id numérico del partido en ESPN, si se conoce. */
  espnId: string | null
}

export interface FormGame {
  result: 'G' | 'E' | 'P'
  opponent: string
  score: string
  home: boolean
  date: string
  /** Goles / puntos del equipo y del rival en ese partido (null si ESPN no los da). */
  goalsFor: number | null
  goalsAgainst: number | null
}

/** Enfrentamiento directo previo (nombres tal como los da ESPN). */
export interface HeadToHeadGame {
  date: string
  home: string
  away: string
  homeScore: number
  awayScore: number
}

export interface StandingRow {
  rank: number | null
  played: number | null
  points: number | null
  record: string | null
  /** Diferencia de goles / puntos de la temporada. */
  goalDiff?: number | null
  wins?: number | null
  ties?: number | null
  losses?: number | null
  /** % de victorias (NBA), 0–1. */
  winPercent?: number | null
  /** Racha (NBA): positiva = victorias seguidas, negativa = derrotas. */
  streak?: number | null
}

export interface LineupPlayer {
  name: string
  jersey: string | null
  position: string | null
  starter: boolean
}

export interface Lineup {
  formation: string | null
  starters: LineupPlayer[]
  bench: LineupPlayer[]
}

export interface Injury {
  name: string
  status: string
  detail: string | null
}

/** Cuotas reales de DraftKings publicadas por ESPN (decimales). */
export interface EspnOdds {
  provider: string
  moneyline: { home: number; draw: number | null; away: number } | null
  /** Moneyline de apertura, para ver el movimiento. */
  openMoneyline: { home: number | null; draw: number | null; away: number | null } | null
  total: { line: number; over: number; under: number } | null
  spread: { homeLine: number; homeOdds: number; awayOdds: number } | null
}

export interface TeamSide<T> {
  home: T
  away: T
}

export interface MatchDetail {
  espnId: string | null
  /** 'ok' con datos de ESPN; 'sin-espn' si ESPN no cubre el partido. */
  state: 'ok' | 'sin-espn' | 'error'
  message: string | null
  venue: { name: string; city: string | null } | null
  records: TeamSide<string | null>
  form: TeamSide<FormGame[]>
  standings: TeamSide<StandingRow | null> & { title: string | null }
  lineups: TeamSide<Lineup | null>
  injuries: TeamSide<Injury[]>
  odds: EspnOdds | null
  /** Enfrentamientos directos (últimos H2H o serie de la temporada en la NBA). */
  h2h: HeadToHeadGame[]
  h2hTitle: string | null
  /** Marcador / estado actual según ESPN. */
  live: { status: MatchStatus; homeScore: number | null; awayScore: number | null; detail: string | null } | null
}

/* ------------------------------------------------------------------ */

export function refFromCenterMatch(match: CenterMatch): MatchRef {
  return {
    key: match.id,
    sport: match.sport,
    leagueKey: match.leagueKey,
    leagueName: match.leagueName,
    home: match.home,
    away: match.away,
    homeBadge: match.homeBadge,
    awayBadge: match.awayBadge,
    start: match.start,
    status: match.status,
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    detail: match.detail,
    espnId: match.id.startsWith('espn:') ? match.id.slice(5) : null,
  }
}

/** Ficha desde una selección de "Armar parley" (con equipos y hora). */
export function refFromLeg(leg: ParleyLeg): MatchRef | null {
  const sides = parseEvent(leg.event)
  if (!sides || !leg.inicio) return null
  const leagueKey = leg.ligaKey ?? inferLeagueKey(leg.competition)
  return {
    key: `${leg.sport}|${leg.event}|${leg.inicio}`,
    sport: leg.sport,
    leagueKey,
    leagueName: leg.competition,
    home: sides.home,
    away: sides.away,
    homeBadge: leg.escudos?.local ?? null,
    awayBadge: leg.escudos?.visitante ?? null,
    start: leg.inicio,
    status: Date.parse(leg.inicio) > Date.now() ? 'upcoming' : 'unknown',
    homeScore: null,
    awayScore: null,
    detail: null,
    espnId: null,
  }
}

/* ------------------------------------------------------------------ */
/* Lectura segura del JSON                                             */
/* ------------------------------------------------------------------ */

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rec(value: unknown, key: string): Json | null {
  if (!isRecord(value)) return null
  const next = value[key]
  return isRecord(next) ? next : null
}

function arr(value: unknown, key: string): unknown[] {
  if (!isRecord(value)) return []
  const next = value[key]
  return Array.isArray(next) ? next : []
}

function str(value: unknown, key: string): string | null {
  if (!isRecord(value)) return null
  const next = value[key]
  if (typeof next === 'string' && next.trim()) return next.trim()
  if (typeof next === 'number' && Number.isFinite(next)) return String(next)
  return null
}

function num(value: unknown, key: string): number | null {
  const text = str(value, key)
  if (text === null) return null
  const parsed = Number(text.replace(/^\+/, ''))
  return Number.isFinite(parsed) ? parsed : null
}

/* ------------------------------------------------------------------ */
/* Resolución del partido en ESPN                                      */
/* ------------------------------------------------------------------ */

async function resolveEspnId(ref: MatchRef): Promise<string | null> {
  if (ref.espnId) return ref.espnId
  if (!espnPath(ref.leagueKey)) return null
  const start = Date.parse(ref.start)
  if (!Number.isFinite(start)) return null
  const today = bogotaDateKey(Date.now())
  const day = bogotaDateKey(start)
  // ESPN agrupa por día de EE. UU.: se prueba el día y el siguiente.
  for (const candidate of [day, addDays(day, 1)]) {
    const result = await fetchLiveDay(ref.leagueKey as string, ref.sport, candidate, today)
    const game = result.games.find(
      (item) =>
        Math.abs(Date.parse(item.start) - start) <= SAME_GAME_MS &&
        sameTeamName(item.home, ref.home) &&
        sameTeamName(item.away, ref.away),
    )
    if (game) return game.id.replace(/^espn:/, '')
  }
  return null
}

/* ------------------------------------------------------------------ */
/* Parseo del summary                                                  */
/* ------------------------------------------------------------------ */

interface Competitor {
  id: string | null
  name: string
  homeAway: 'home' | 'away'
  record: string | null
  score: number | null
}

function competitors(summary: unknown): Competitor[] {
  const competition = arr(rec(summary, 'header'), 'competitions')[0]
  return arr(competition, 'competitors')
    .filter(isRecord)
    .map((item) => {
      const team = rec(item, 'team')
      const records = arr(item, 'record').filter(isRecord)
      const total = records.find((entry) => str(entry, 'type') === 'total') ?? records[0]
      return {
        id: str(team, 'id'),
        name: str(team, 'displayName') ?? '',
        homeAway: str(item, 'homeAway') === 'away' ? ('away' as const) : ('home' as const),
        record: str(total, 'summary') ?? str(total, 'displayValue'),
        score: num(item, 'score'),
      }
    })
}

function liveState(summary: unknown): MatchDetail['live'] {
  const competition = arr(rec(summary, 'header'), 'competitions')[0]
  const status = rec(competition, 'status')
  const type = rec(status, 'type')
  const state = str(type, 'state')
  if (!state) return null
  const sides = competitors(summary)
  const home = sides.find((side) => side.homeAway === 'home')
  const away = sides.find((side) => side.homeAway === 'away')
  const finished = type?.completed === true || state === 'post'
  const mapped: MatchStatus =
    str(type, 'name') === 'STATUS_POSTPONED' ? 'postponed' : finished ? 'finished' : state === 'in' ? 'live' : 'upcoming'
  return {
    status: mapped,
    homeScore: mapped === 'upcoming' ? null : (home?.score ?? null),
    awayScore: mapped === 'upcoming' ? null : (away?.score ?? null),
    detail: mapped === 'live' ? (str(type, 'shortDetail') ?? str(status, 'displayClock')) : null,
  }
}

/**
 * Goles del equipo y del rival en un partido de `lastFiveGames`. Con el id
 * del equipo se usa el lado local / visitante; si no, el resultado (G / E / P)
 * decide cuál de los dos marcadores es el del equipo.
 */
export function teamGoals(game: unknown, result: FormGame['result'], teamId: string | null): { for: number; against: number } | null {
  let home = num(game, 'homeTeamScore')
  let away = num(game, 'awayTeamScore')
  if (home === null || away === null) {
    const parts = /^(\d+)\s*-\s*(\d+)$/.exec(str(game, 'score') ?? '')
    if (!parts) return null
    home = Number(parts[1])
    away = Number(parts[2])
  }
  if (teamId && str(game, 'homeTeamId') === teamId) return { for: home, against: away }
  if (teamId && str(game, 'awayTeamId') === teamId) return { for: away, against: home }
  const high = Math.max(home, away)
  const low = Math.min(home, away)
  if (result === 'G') return { for: high, against: low }
  if (result === 'P') return { for: low, against: high }
  return { for: home, against: away }
}

function parseForm(summary: unknown, teamId: string | null, teamName: string): FormGame[] {
  const entry = arr(summary, 'lastFiveGames')
    .filter(isRecord)
    .find((item) => {
      const team = rec(item, 'team')
      return (teamId && str(team, 'id') === teamId) || sameTeamName(str(team, 'displayName') ?? '', teamName)
    })
  return arr(entry, 'events')
    .filter(isRecord)
    .map((game): FormGame | null => {
      const raw = str(game, 'gameResult')
      const result = raw === 'W' ? 'G' : raw === 'L' ? 'P' : raw === 'D' || raw === 'T' ? 'E' : null
      if (!result) return null
      const goals = teamGoals(game, result, teamId)
      return {
        result,
        opponent: str(rec(game, 'opponent'), 'displayName') ?? '',
        score: str(game, 'score') ?? '',
        home: str(game, 'atVs') !== '@',
        date: str(game, 'gameDate') ?? '',
        goalsFor: goals?.for ?? null,
        goalsAgainst: goals?.against ?? null,
      }
    })
    .filter((game): game is FormGame => game !== null)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
}

function parseStandings(summary: unknown, teamName: string): StandingRow | null {
  for (const group of arr(rec(summary, 'standings'), 'groups')) {
    for (const entry of arr(rec(group, 'standings'), 'entries')) {
      if (!isRecord(entry) || !sameTeamName(str(entry, 'team') ?? '', teamName)) continue
      const stats = new Map<string, Json>()
      for (const stat of arr(entry, 'stats')) if (isRecord(stat)) stats.set(str(stat, 'name') ?? '', stat)
      const value = (name: string) => num(stats.get(name), 'value')
      return {
        rank: value('rank'),
        played: value('gamesPlayed'),
        points: value('points'),
        record: str(stats.get('overall'), 'displayValue') ?? (value('wins') !== null && value('losses') !== null ? `${value('wins')}-${value('losses')}` : null),
        goalDiff: value('pointDifferential'),
        wins: value('wins'),
        ties: value('ties'),
        losses: value('losses'),
        winPercent: value('winPercent'),
        streak: value('streak'),
      }
    }
  }
  return null
}

/** Enfrentamientos directos terminados de `seasonseries` (H2H o serie NBA). */
export function parseHeadToHead(summary: unknown): { games: HeadToHeadGame[]; title: string | null } {
  const series = arr(summary, 'seasonseries').filter(isRecord)
  const entry = series.find((item) => str(item, 'type') === 'head-to-head') ?? series[0]
  if (!entry) return { games: [], title: null }
  const games = arr(entry, 'events')
    .filter(isRecord)
    .map((event): HeadToHeadGame | null => {
      const status = rec(event, 'statusType')
      if (status && status.completed !== true && str(status, 'state') !== 'post') return null
      const sides = arr(event, 'competitors').filter(isRecord)
      const home = sides.find((side) => str(side, 'homeAway') === 'home')
      const away = sides.find((side) => str(side, 'homeAway') === 'away')
      const homeScore = num(home, 'score')
      const awayScore = num(away, 'score')
      const homeName = str(rec(home, 'team'), 'displayName')
      const awayName = str(rec(away, 'team'), 'displayName')
      if (homeScore === null || awayScore === null || !homeName || !awayName) return null
      return { date: str(event, 'date') ?? '', home: homeName, away: awayName, homeScore, awayScore }
    })
    .filter((game): game is HeadToHeadGame => game !== null)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, 5)
  return { games, title: str(entry, 'seriesLabel') ?? str(entry, 'title') }
}

function standingsTitle(summary: unknown): string | null {
  const group = arr(rec(summary, 'standings'), 'groups')[0]
  return str(group, 'header') ?? str(rec(summary, 'standings'), 'header')
}

function player(entry: Json, starter: boolean): LineupPlayer | null {
  const athlete = rec(entry, 'athlete')
  const name = str(athlete, 'displayName') ?? str(athlete, 'fullName')
  if (!name) return null
  return {
    name,
    jersey: str(entry, 'jersey') ?? str(athlete, 'jersey'),
    position: str(rec(entry, 'position'), 'abbreviation') ?? str(rec(athlete, 'position'), 'abbreviation'),
    starter,
  }
}

function parseLineup(summary: unknown, teamId: string | null, teamName: string): Lineup | null {
  // Fútbol: rosters con titulares y formación.
  const roster = arr(summary, 'rosters')
    .filter(isRecord)
    .find((item) => {
      const team = rec(item, 'team')
      return (teamId && str(team, 'id') === teamId) || sameTeamName(str(team, 'displayName') ?? '', teamName)
    })
  if (roster && arr(roster, 'roster').length > 0) {
    const players = arr(roster, 'roster')
      .filter(isRecord)
      .map((entry) => player(entry, entry.starter === true))
      .filter((item): item is LineupPlayer => item !== null)
    return {
      formation: str(roster, 'formation'),
      starters: players.filter((item) => item.starter),
      bench: players.filter((item) => !item.starter),
    }
  }
  // Baloncesto: titulares del boxscore (cuando el partido empezó).
  const box = arr(rec(summary, 'boxscore'), 'players')
    .filter(isRecord)
    .find((item) => {
      const team = rec(item, 'team')
      return (teamId && str(team, 'id') === teamId) || sameTeamName(str(team, 'displayName') ?? '', teamName)
    })
  const athletes = arr(arr(box, 'statistics')[0], 'athletes').filter(isRecord)
  if (athletes.length === 0) return null
  const players = athletes
    .map((entry) => player(entry, entry.starter === true))
    .filter((item): item is LineupPlayer => item !== null)
  return { formation: null, starters: players.filter((item) => item.starter), bench: players.filter((item) => !item.starter) }
}

function parseInjuries(summary: unknown, teamId: string | null, teamName: string): Injury[] {
  const entry = arr(summary, 'injuries')
    .filter(isRecord)
    .find((item) => {
      const team = rec(item, 'team')
      return (teamId && str(team, 'id') === teamId) || sameTeamName(str(team, 'displayName') ?? '', teamName)
    })
  return arr(entry, 'injuries')
    .filter(isRecord)
    .map((item) => {
      const name = str(rec(item, 'athlete'), 'displayName')
      if (!name) return null
      const details = rec(item, 'details')
      return { name, status: str(item, 'status') ?? '', detail: str(details, 'type') }
    })
    .filter((item): item is Injury => item !== null)
}

function parseOdds(summary: unknown): EspnOdds | null {
  const pick = [...arr(summary, 'pickcenter'), ...arr(summary, 'odds')].find(isRecord)
  if (!pick) return null
  const homeMl = americanToDecimal(num(rec(pick, 'homeTeamOdds'), 'moneyLine'))
  const awayMl = americanToDecimal(num(rec(pick, 'awayTeamOdds'), 'moneyLine'))
  const drawMl = americanToDecimal(num(rec(pick, 'drawOdds'), 'moneyLine'))
  const moneyline = homeMl && awayMl ? { home: homeMl, draw: drawMl, away: awayMl } : null
  const ml = rec(pick, 'moneyline')
  const open = (side: string) => americanToDecimal(str(rec(rec(ml, side), 'open'), 'odds'))
  const openMoneyline = ml ? { home: open('home'), draw: open('draw'), away: open('away') } : null
  const line = num(pick, 'overUnder')
  const over = americanToDecimal(num(pick, 'overOdds'))
  const under = americanToDecimal(num(pick, 'underOdds'))
  const total = line !== null && over && under ? { line, over, under } : null
  const spreadLine = num(pick, 'spread')
  const homeSpreadOdds = americanToDecimal(num(rec(pick, 'homeTeamOdds'), 'spreadOdds'))
  const awaySpreadOdds = americanToDecimal(num(rec(pick, 'awayTeamOdds'), 'spreadOdds'))
  const spread =
    spreadLine !== null && homeSpreadOdds && awaySpreadOdds
      ? { homeLine: spreadLine, homeOdds: homeSpreadOdds, awayOdds: awaySpreadOdds }
      : null
  if (!moneyline && !total && !spread) return null
  return { provider: str(rec(pick, 'provider'), 'name') ?? 'DraftKings', moneyline, openMoneyline, total, spread }
}

/** Convierte el summary de ESPN en la ficha (orientada al local/visitante de la app). */
export function parseSummary(summary: unknown, ref: MatchRef, espnId: string): MatchDetail {
  const sides = competitors(summary)
  let home = sides.find((side) => side.homeAway === 'home') ?? null
  let away = sides.find((side) => side.homeAway === 'away') ?? null
  // Si ESPN tiene local y visitante al revés que la app, se invierten.
  const swapped = Boolean(home && away && sameTeamName(home.name, ref.away) && sameTeamName(away.name, ref.home))
  if (swapped) [home, away] = [away, home]
  const venue = rec(rec(summary, 'gameInfo'), 'venue')
  const venueName = str(venue, 'fullName')
  const odds = parseOdds(summary)
  const orientedOdds: EspnOdds | null =
    odds && swapped
      ? {
          ...odds,
          moneyline: odds.moneyline ? { home: odds.moneyline.away, draw: odds.moneyline.draw, away: odds.moneyline.home } : null,
          openMoneyline: odds.openMoneyline
            ? { home: odds.openMoneyline.away, draw: odds.openMoneyline.draw, away: odds.openMoneyline.home }
            : null,
          spread: odds.spread ? { homeLine: -odds.spread.homeLine, homeOdds: odds.spread.awayOdds, awayOdds: odds.spread.homeOdds } : null,
        }
      : odds
  const live = liveState(summary)
  const h2h = parseHeadToHead(summary)
  const homeName = home?.name || ref.home
  const awayName = away?.name || ref.away
  return {
    espnId,
    state: 'ok',
    message: null,
    venue: venueName ? { name: venueName, city: str(rec(venue, 'address'), 'city') } : null,
    records: { home: home?.record ?? null, away: away?.record ?? null },
    form: { home: parseForm(summary, home?.id ?? null, homeName), away: parseForm(summary, away?.id ?? null, awayName) },
    standings: { home: parseStandings(summary, homeName), away: parseStandings(summary, awayName), title: standingsTitle(summary) },
    lineups: { home: parseLineup(summary, home?.id ?? null, homeName), away: parseLineup(summary, away?.id ?? null, awayName) },
    injuries: { home: parseInjuries(summary, home?.id ?? null, homeName), away: parseInjuries(summary, away?.id ?? null, awayName) },
    odds: orientedOdds,
    h2h: h2h.games,
    h2hTitle: h2h.title,
    live:
      live && swapped
        ? { ...live, homeScore: live.awayScore, awayScore: live.homeScore }
        : live,
  }
}

function emptyDetail(state: MatchDetail['state'], message: string): MatchDetail {
  return {
    espnId: null,
    state,
    message,
    venue: null,
    records: { home: null, away: null },
    form: { home: [], away: [] },
    standings: { home: null, away: null, title: null },
    lineups: { home: null, away: null },
    injuries: { home: [], away: [] },
    odds: null,
    h2h: [],
    h2hTitle: null,
    live: null,
  }
}

/* ------------------------------------------------------------------ */
/* Carga con caché                                                     */
/* ------------------------------------------------------------------ */

const cache = new Map<string, { at: number; ttl: number; detail: MatchDetail }>()
const inFlight = new Map<string, Promise<MatchDetail>>()

export function loadMatchDetail(ref: MatchRef): Promise<MatchDetail> {
  const cached = cache.get(ref.key)
  if (cached && Date.now() - cached.at < cached.ttl) return Promise.resolve(cached.detail)
  const pending = inFlight.get(ref.key)
  if (pending) return pending

  const request = (async (): Promise<MatchDetail> => {
    const path = espnPath(ref.leagueKey)
    if (!path) {
      return emptyDetail('sin-espn', 'ESPN no cubre esta competición: no hay alineaciones, racha ni cuotas de DraftKings.')
    }
    try {
      const espnId = await resolveEspnId(ref)
      if (!espnId) return emptyDetail('sin-espn', 'ESPN no tiene este partido en su agenda.')
      const controller = new AbortController()
      const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
      try {
        const response = await fetch(`${API_BASE}/${path}/summary?event=${encodeURIComponent(espnId)}`, {
          signal: controller.signal,
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const detail = parseSummary((await response.json()) as unknown, ref, espnId)
        cache.set(ref.key, { at: Date.now(), ttl: detail.live?.status === 'live' ? LIVE_TTL_MS : TTL_MS, detail })
        return detail
      } finally {
        window.clearTimeout(timeout)
      }
    } catch {
      return emptyDetail('error', 'ESPN no respondió: inténtalo de nuevo en unos segundos.')
    }
  })().finally(() => inFlight.delete(ref.key))

  inFlight.set(ref.key, request)
  return request
}

/* ------------------------------------------------------------------ */
/* Cuotas reales para las opciones de la ficha                         */
/* ------------------------------------------------------------------ */

export interface RealQuote {
  market: Market
  line: string
  selection: string
  odds: number
  provider: 'The Odds API' | 'API-Sports' | 'DraftKings (ESPN)'
  /** Pata real ya armada (The Odds API / API-Sports), si existe. */
  leg?: ParleyLeg
}

function signedLine(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

/** Cuotas de DraftKings (ESPN) como opciones de mercado. */
export function espnQuotes(odds: EspnOdds | null, ref: MatchRef): RealQuote[] {
  if (!odds) return []
  const provider = 'DraftKings (ESPN)' as const
  const quotes: RealQuote[] = []
  if (odds.moneyline) {
    quotes.push({ market: 'Gana', line: 'ML', selection: ref.home, odds: odds.moneyline.home, provider })
    quotes.push({ market: 'Gana', line: 'ML', selection: ref.away, odds: odds.moneyline.away, provider })
    if (odds.moneyline.draw) quotes.push({ market: 'Gana', line: 'ML', selection: 'Empate', odds: odds.moneyline.draw, provider })
  }
  if (odds.total) {
    const market: Market = ref.sport === 'baloncesto' ? 'Puntos totales' : 'Goles'
    quotes.push({ market, line: `Más de ${odds.total.line}`, selection: 'Total del partido', odds: odds.total.over, provider })
    quotes.push({ market, line: `Menos de ${odds.total.line}`, selection: 'Total del partido', odds: odds.total.under, provider })
  }
  if (odds.spread && ref.sport === 'baloncesto') {
    quotes.push({ market: 'Hándicap', line: signedLine(odds.spread.homeLine), selection: ref.home, odds: odds.spread.homeOdds, provider })
    quotes.push({ market: 'Hándicap', line: signedLine(-odds.spread.homeLine), selection: ref.away, odds: odds.spread.awayOdds, provider })
  }
  return quotes
}

/** Patas reales de la app (The Odds API / API-Sports) del mismo partido. */
export function legsForRef(ref: MatchRef, selections: ParleyLeg[]): ParleyLeg[] {
  const start = Date.parse(ref.start)
  return selections.filter((leg) => {
    if (!leg.esDatoReal || leg.sport !== ref.sport || !leg.inicio) return false
    if (Math.abs(Date.parse(leg.inicio) - start) > SAME_GAME_MS) return false
    const sides = parseEvent(leg.event)
    return Boolean(sides && sameTeamName(sides.home, ref.home) && sameTeamName(sides.away, ref.away))
  })
}
