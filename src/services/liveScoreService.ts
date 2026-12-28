/**
 * Marcadores en vivo (gratis) desde el scoreboard público de ESPN.
 *
 * - No usa clave ni descuenta créditos de The Odds API, por eso se puede
 *   consultar a menudo: con partidos en juego la caché dura 25 segundos.
 * - Entrega estado real (programado, en juego, descanso, final), minuto o
 *   cuarto y marcador. Si un dato no viene en el feed, no se muestra.
 * - Es un feed no oficial: si deja de responder, el centro sigue con
 *   The Odds API y TheSportsDB.
 * - Solo acepta un día por consulta (fecha AAAAMMDD, día de EE. UU.).
 */

import type { Sport } from '../types'

const API_BASE = 'https://site.api.espn.com/apis/site/v2/sports'
const CACHE_PREFIX = 'pronosticador-pro:live-scores:v1:'
const REQUEST_TIMEOUT_MS = 8000
const SEC = 1000
const MIN = 60 * SEC
export const LIVE_TTL_MS = 25 * SEC
const TODAY_TTL_MS = 2 * MIN
const FUTURE_TTL_MS = 30 * MIN
const PAST_TTL_MS = 6 * 60 * MIN

/** Liga de The Odds API (o de TheSportsDB) → ruta del scoreboard de ESPN. */
const ESPN_PATHS: Record<string, string> = {
  soccer_epl: 'soccer/eng.1',
  soccer_spain_la_liga: 'soccer/esp.1',
  soccer_italy_serie_a: 'soccer/ita.1',
  soccer_germany_bundesliga: 'soccer/ger.1',
  soccer_france_ligue_one: 'soccer/fra.1',
  soccer_uefa_champs_league: 'soccer/uefa.champions',
  soccer_uefa_europa_league: 'soccer/uefa.europa',
  soccer_uefa_europa_conference_league: 'soccer/uefa.europa.conf',
  soccer_uefa_nations_league: 'soccer/uefa.nations',
  soccer_international_friendlies: 'soccer/fifa.friendly',
  soccer_spain_copa_del_rey: 'soccer/esp.copa_del_rey',
  soccer_italy_coppa_italia: 'soccer/ita.coppa_italia',
  soccer_germany_dfb_pokal: 'soccer/ger.dfb_pokal',
  soccer_france_coupe_de_france: 'soccer/fra.coupe_de_france',
  soccer_england_efl_cup: 'soccer/eng.league_cup',
  soccer_portugal_primeira_liga: 'soccer/por.1',
  soccer_netherlands_eredivisie: 'soccer/ned.1',
  soccer_efl_champ: 'soccer/eng.2',
  soccer_usa_mls: 'soccer/usa.1',
  soccer_brazil_campeonato: 'soccer/bra.1',
  soccer_brazil_serie_b: 'soccer/bra.2',
  soccer_argentina_primera_division: 'soccer/arg.1',
  soccer_chile_campeonato: 'soccer/chi.1',
  soccer_mexico_ligamx: 'soccer/mex.1',
  soccer_conmebol_copa_libertadores: 'soccer/conmebol.libertadores',
  soccer_conmebol_copa_sudamericana: 'soccer/conmebol.sudamericana',
  basketball_nba: 'basketball/nba',
  // Ligas que The Odds API no cubre: solo agenda y marcador de ESPN.
  'espn:col.1': 'soccer/col.1',
  'espn:col.copa': 'soccer/col.copa',
  'espn:arg.copa': 'soccer/arg.copa',
  'espn:por.taca.portugal': 'soccer/por.taca.portugal',
  'espn:eng.fa': 'soccer/eng.fa',
  'espn:sco.1': 'soccer/sco.1',
  // Marcador general de fútbol de ESPN (todas las ligas que ESPN publica ese
  // día): respaldo por fecha cuando la pata no trae una liga reconocible.
  'espn:all': 'soccer/all',
  // Ligas sin clave de The Odds API (modo solo TheSportsDB).
  'tsdb:4328': 'soccer/eng.1',
  'tsdb:4335': 'soccer/esp.1',
  'tsdb:4332': 'soccer/ita.1',
  'tsdb:4331': 'soccer/ger.1',
  'tsdb:4334': 'soccer/fra.1',
  'tsdb:4480': 'soccer/uefa.champions',
  'tsdb:4387': 'basketball/nba',
}

/**
 * Nombre de competición (título de The Odds API o nombre del centro) → clave
 * de liga. Sirve para patas guardadas antes de que existiera `ligaKey`.
 */
const COMPETITION_KEYS: [RegExp, string][] = [
  [/^nba$/i, 'basketball_nba'],
  [/euroleague/i, 'basketball_euroleague'],
  [/^(epl|premier league|english premier league)$/i, 'soccer_epl'],
  [/^la ?liga( - spain)?$/i, 'soccer_spain_la_liga'],
  [/^serie a( - italy)?$/i, 'soccer_italy_serie_a'],
  [/^bundesliga( - germany)?$/i, 'soccer_germany_bundesliga'],
  [/^ligue 1( - france)?$/i, 'soccer_france_ligue_one'],
  [/champions league$/i, 'soccer_uefa_champs_league'],
  [/^(uefa )?europa league$/i, 'soccer_uefa_europa_league'],
  [/conference league$/i, 'soccer_uefa_europa_conference_league'],
  [/nations league$/i, 'soccer_uefa_nations_league'],
  [/^copa del rey$/i, 'soccer_spain_copa_del_rey'],
  [/^coppa italia$/i, 'soccer_italy_coppa_italia'],
  [/^dfb-?pokal$/i, 'soccer_germany_dfb_pokal'],
  [/^coupe de france$/i, 'soccer_france_coupe_de_france'],
  [/^efl cup$/i, 'soccer_england_efl_cup'],
  [/^primeira liga( - portugal)?$/i, 'soccer_portugal_primeira_liga'],
  [/eredivisie$/i, 'soccer_netherlands_eredivisie'],
  [/^championship$/i, 'soccer_efl_champ'],
  [/^mls$/i, 'soccer_usa_mls'],
  [/^(brazil série a|brasileirão( série a)?)$/i, 'soccer_brazil_campeonato'],
  [/^(brazil série b|brasileirão série b)$/i, 'soccer_brazil_serie_b'],
  [/^(primera división - argentina|liga profesional argentina)$/i, 'soccer_argentina_primera_division'],
  [/^(primera división - chile|primera división de chile)$/i, 'soccer_chile_campeonato'],
  [/^copa libertadores$/i, 'soccer_conmebol_copa_libertadores'],
  [/^copa sudamericana$/i, 'soccer_conmebol_copa_sudamericana'],
  [/^liga betplay( \(colombia\))?$/i, 'espn:col.1'],
  [/^copa colombia$/i, 'espn:col.copa'],
  [/^copa argentina$/i, 'espn:arg.copa'],
]

/**
 * Competición de API-Sports ("Primeira Liga · Portugal", "Serie A · Brazil")
 * → clave de liga. El país desambigua nombres repetidos (Serie A de Italia y
 * de Brasil, Premier League de Inglaterra y de otros países).
 */
const COUNTRY_KEYS: [RegExp, RegExp, string][] = [
  [/^premier league$/, /^england$/, 'soccer_epl'],
  [/^championship$/, /^england$/, 'soccer_efl_champ'],
  [/^(fa cup)$/, /^england$/, 'espn:eng.fa'],
  [/^(league cup|efl cup|carabao cup)$/, /^england$/, 'soccer_england_efl_cup'],
  [/^la ?liga$/, /^spain$/, 'soccer_spain_la_liga'],
  [/^copa del rey$/, /^spain$/, 'soccer_spain_copa_del_rey'],
  [/^serie a$/, /^italy$/, 'soccer_italy_serie_a'],
  [/^coppa italia$/, /^italy$/, 'soccer_italy_coppa_italia'],
  [/^bundesliga$/, /^germany$/, 'soccer_germany_bundesliga'],
  [/^dfb pokal$/, /^germany$/, 'soccer_germany_dfb_pokal'],
  [/^ligue 1$/, /^france$/, 'soccer_france_ligue_one'],
  [/^coupe de france$/, /^france$/, 'soccer_france_coupe_de_france'],
  [/^(primeira liga|liga portugal( betclic)?)$/, /^portugal$/, 'soccer_portugal_primeira_liga'],
  [/^taca de portugal$/, /^portugal$/, 'espn:por.taca.portugal'],
  [/^eredivisie$/, /^netherlands$/, 'soccer_netherlands_eredivisie'],
  [/^premiership$/, /^scotland$/, 'espn:sco.1'],
  [/^(major league soccer|mls)$/, /^usa$/, 'soccer_usa_mls'],
  [/^serie a$/, /^brazil$/, 'soccer_brazil_campeonato'],
  [/^serie b$/, /^brazil$/, 'soccer_brazil_serie_b'],
  [/^(liga profesional argentina|primera division)$/, /^argentina$/, 'soccer_argentina_primera_division'],
  [/^copa argentina$/, /^argentina$/, 'espn:arg.copa'],
  [/^primera division$/, /^chile$/, 'soccer_chile_campeonato'],
  [/^liga mx$/, /^mexico$/, 'soccer_mexico_ligamx'],
  [/^(primera a|liga betplay)$/, /^colombia$/, 'espn:col.1'],
  [/^copa colombia$/, /^colombia$/, 'espn:col.copa'],
]

function plainName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function inferLeagueKey(competition: string): string | null {
  const name = competition.trim()
  const direct = COMPETITION_KEYS.find(([pattern]) => pattern.test(name))?.[1]
  if (direct) return direct
  // "Nombre · País" (API-Sports) o "Nombre - País" (The Odds API).
  const parts = name.split(/\s+[·|]\s+|\s+-\s+/)
  const league = plainName(parts[0] ?? '')
  const country = plainName(parts[1] ?? '')
  if (country) {
    const byCountry = COUNTRY_KEYS.find(([pattern, place]) => pattern.test(league) && place.test(country))?.[2]
    if (byCountry) return byCountry
  }
  // Con un país que no está en la tabla no se adivina ("Serie A · Ecuador").
  const plain = country ? null : COMPETITION_KEYS.find(([pattern]) => pattern.test(parts[0] ?? ''))?.[1]
  if (plain) return plain
  // Nombres sin país, pero inconfundibles.
  if (/^(liga portugal( betclic)?|primeira liga)$/.test(league)) return 'soccer_portugal_primeira_liga'
  if (/^taca de portugal$/.test(league)) return 'espn:por.taca.portugal'
  return null
}

/** Ruta de ESPN (p. ej. 'soccer/eng.1') de una liga, o null si ESPN no la cubre. */
export function espnPath(leagueKey: string | undefined | null): string | null {
  return (leagueKey && ESPN_PATHS[leagueKey]) || null
}

export function hasLiveFeed(leagueKey: string | undefined | null): boolean {
  return Boolean(leagueKey && ESPN_PATHS[leagueKey])
}

export type LiveStatus = 'live' | 'finished' | 'upcoming' | 'postponed'

export interface LiveGame {
  id: string
  sport: Sport
  home: string
  away: string
  homeLogo: string | null
  awayLogo: string | null
  /** Inicio en ISO (UTC). */
  start: string
  status: LiveStatus
  homeScore: number | null
  awayScore: number | null
  /** Minuto, cuarto, "Descanso"… solo si el feed lo informa. */
  detail: string | null
}

export interface LiveDayResult {
  games: LiveGame[]
  /** false si ESPN no respondió (se usa lo último guardado si existe). */
  ok: boolean
}

interface CacheEntry {
  at: number
  ttl: number
  games: LiveGame[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function ordinalQuarter(period: number): string {
  return period > 4 ? `Prórroga ${period - 4}` : `${period}.º cuarto`
}

/** Estado y detalle a partir de status.type de ESPN. */
function parseStatus(
  sport: Sport,
  status: Record<string, unknown>,
): Pick<LiveGame, 'status' | 'detail'> {
  const type = isRecord(status.type) ? status.type : {}
  const name = (text(type.name) ?? '').toUpperCase()
  const state = text(type.state)
  const clock = text(status.displayClock)
  const period = num(status.period) ?? 0

  if (/POSTPONED|CANCEL|ABANDON|SUSPENDED|FORFEIT/.test(name)) {
    return { status: 'postponed', detail: null }
  }
  if (state === 'post') {
    const detail = /PEN/.test(name) ? 'Penales' : /AET|OVERTIME/.test(name) ? 'Prórroga' : null
    return { status: 'finished', detail }
  }
  if (state === 'in') {
    if (/HALFTIME/.test(name)) {
      return { status: 'live', detail: sport === 'futbol' ? 'Descanso' : 'Medio tiempo' }
    }
    if (sport === 'baloncesto') {
      if (/END_PERIOD/.test(name) && period > 0) return { status: 'live', detail: `Fin del ${ordinalQuarter(period)}` }
      if (period > 0) return { status: 'live', detail: clock ? `${ordinalQuarter(period)} · ${clock}` : ordinalQuarter(period) }
      return { status: 'live', detail: null }
    }
    if (/END_PERIOD/.test(name)) return { status: 'live', detail: 'Fin del tiempo reglamentario' }
    return { status: 'live', detail: clock && clock !== "0'" ? clock : null }
  }
  return { status: 'upcoming', detail: /DELAY/.test(name) ? 'Retrasado' : null }
}

function parseGames(sport: Sport, payload: unknown): LiveGame[] {
  if (!isRecord(payload) || !Array.isArray(payload.events)) return []
  const games: LiveGame[] = []
  for (const event of payload.events) {
    if (!isRecord(event)) continue
    const id = text(event.id)
    const date = text(event.date)
    const competition = Array.isArray(event.competitions) ? event.competitions.find(isRecord) : null
    const status = isRecord(event.status) ? event.status : isRecord(competition?.status) ? competition.status : null
    if (!id || !date || !competition || !status || !Array.isArray(competition.competitors)) continue
    const sides = competition.competitors.filter(isRecord)
    const home = sides.find((side) => side.homeAway === 'home')
    const away = sides.find((side) => side.homeAway === 'away')
    const homeTeam = isRecord(home?.team) ? home.team : null
    const awayTeam = isRecord(away?.team) ? away.team : null
    const homeName = text(homeTeam?.displayName)
    const awayName = text(awayTeam?.displayName)
    const start = Date.parse(date)
    if (!homeName || !awayName || Number.isNaN(start)) continue

    const parsed = parseStatus(sport, status)
    const showScore = parsed.status === 'live' || parsed.status === 'finished'
    games.push({
      id: `espn:${id}`,
      sport,
      home: homeName,
      away: awayName,
      homeLogo: text(homeTeam?.logo),
      awayLogo: text(awayTeam?.logo),
      start: new Date(start).toISOString(),
      status: parsed.status,
      homeScore: showScore ? num(home?.score) : null,
      awayScore: showScore ? num(away?.score) : null,
      detail: parsed.detail,
    })
  }
  return games
}

function readCache(key: string, allowStale: boolean): CacheEntry | null {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return null
    const entry = JSON.parse(raw) as CacheEntry
    if (!allowStale && Date.now() - entry.at > entry.ttl) return null
    return entry
  } catch {
    return null
  }
}

function writeCache(key: string, games: LiveGame[], ttl: number) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), ttl, games }))
  } catch {
    // Sin espacio: la próxima consulta vuelve a la red.
  }
}

/** Caché corta si hay partidos en juego o por empezar; larga para días cerrados. */
function ttlFor(games: LiveGame[], day: string, todayKey: string): number {
  const now = Date.now()
  const active = games.some(
    (game) =>
      game.status === 'live' ||
      (game.status === 'upcoming' && Math.abs(Date.parse(game.start) - now) < 15 * MIN),
  )
  if (active) return LIVE_TTL_MS
  if (day === todayKey) return TODAY_TTL_MS
  return day < todayKey ? PAST_TTL_MS : FUTURE_TTL_MS
}

const inFlight = new Map<string, Promise<LiveDayResult>>()

/**
 * Partidos de una liga en un día (AAAA-MM-DD, día de EE. UU. según ESPN).
 * `force` ignora la caché (botón "Actualizar marcadores").
 */
export function fetchLiveDay(
  leagueKey: string,
  sport: Sport,
  day: string,
  todayKey: string,
  force = false,
): Promise<LiveDayResult> {
  const path = ESPN_PATHS[leagueKey]
  if (!path) return Promise.resolve({ games: [], ok: false })
  const key = `${path}|${day}`
  if (!force) {
    const cached = readCache(key, false)
    if (cached) return Promise.resolve({ games: cached.games, ok: true })
  }
  const pending = inFlight.get(key)
  if (pending) return pending

  const request = (async (): Promise<LiveDayResult> => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const response = await fetch(`${API_BASE}/${path}/scoreboard?dates=${day.replace(/-/g, '')}`, {
        // ESPN ya limita su caché HTTP a pocos segundos (max-age ≤ 10).
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const games = parseGames(sport, (await response.json()) as unknown)
      writeCache(key, games, ttlFor(games, day, todayKey))
      return { games, ok: true }
    } catch {
      const stale = readCache(key, true)
      return { games: stale?.games ?? [], ok: false }
    } finally {
      window.clearTimeout(timeout)
      inFlight.delete(key)
    }
  })()
  inFlight.set(key, request)
  return request
}
