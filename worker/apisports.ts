/**
 * Adaptador de API-Sports (API-Football v3 y API-Basketball v1) para el
 * Worker de GanaPlay: respaldo de The Odds API.
 *
 * Devuelve los partidos con cuotas en el MISMO formato de evento que The Odds
 * API (id, sport_title, commence_time, home_team, away_team, bookmakers[].
 * markets[].outcomes[]), para que la app los procese con el mismo código.
 * Mercados extra que The Odds API no da en el plan actual: btts (Ambos
 * Marcan), double_chance (Gana o Empata) y corners_totals (Tiros de Esquina).
 *
 * Cuidado del cupo diario (plan gratis ≈ 100 consultas/día):
 * - Un tablero por deporte y día (America/Bogota), cacheado 3 h (fútbol) o
 *   12 h (baloncesto, cuyas cuotas se actualizan una vez al día).
 * - Contador diario propio en KV con tope (APISPORTS_DAILY_LIMIT, 90 por
 *   defecto) y lectura de x-ratelimit-requests-remaining.
 * - Si el cupo se agota o la clave falla, se bloquea hasta el día siguiente
 *   (o 10 min si es la clave) y se sirve la copia guardada.
 *
 * Nada se inventa: un partido sin nombres de equipos, sin hora o sin cuotas
 * válidas se descarta. Un mercado que no viene no se rellena.
 */

export interface ApiSportsEnv {
  /** Secreto: `npx wrangler secret put APISPORTS_KEY`. */
  APISPORTS_KEY?: string
  /** Tope propio de consultas por día (America/Bogota). Por defecto 90. */
  APISPORTS_DAILY_LIMIT?: string
  /** Páginas de /odds de fútbol por día (10 partidos cada una). Por defecto 2. */
  APISPORTS_ODDS_PAGES?: string
  /** Partidos de baloncesto por día a los que se piden cuotas. Por defecto 4. */
  APISPORTS_BASKETBALL_GAMES?: string
  /** Consultas por minuto que se permiten hacia API-Sports. Por defecto 8. */
  APISPORTS_PER_MINUTE?: string
}

export type ApiSportsSport = 'futbol' | 'baloncesto'

export type ApiSportsCode =
  | 'APISPORTS_MISSING_KEY'
  | 'APISPORTS_INVALID_KEY'
  | 'APISPORTS_LIMIT'
  | 'APISPORTS_PLAN'
  | 'APISPORTS_RATE_LIMITED'
  | 'APISPORTS_UNAVAILABLE'

export class ApiSportsError extends Error {
  readonly code: ApiSportsCode
  readonly status: number
  /** HTTP real que devolvió API-Sports (null si no llegó a responder). */
  readonly upstreamHttp: number | null

  constructor(code: ApiSportsCode, status: number, message: string, upstreamHttp: number | null = null) {
    super(message)
    this.code = code
    this.status = status
    this.upstreamHttp = upstreamHttp
  }
}

const HOSTS: Record<ApiSportsSport, string> = {
  futbol: 'https://v3.football.api-sports.io',
  baloncesto: 'https://v1.basketball.api-sports.io',
}

const TIMEZONE = 'America/Bogota'
/** Tablero de fútbol: 3 h. Baloncesto: 12 h (sus cuotas cambian una vez al día). */
export const BOARD_TTL: Record<ApiSportsSport, number> = { futbol: 3 * 60 * 60, baloncesto: 12 * 60 * 60 }
/** Partidos no empezados. Sin estado, decide la hora. */
const NOT_STARTED = new Set(['NS', 'TBD'])
/** Se deja un margen antes del límite que informa la API. */
const REMAINING_RESERVE = 3

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** Cuota decimal válida (API-Sports la entrega como texto, p. ej. "1.85"). */
function odd(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? '').replace(',', '.'))
  return Number.isFinite(parsed) && parsed > 1 && parsed < 1000 ? parsed : null
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Fecha de Colombia (YYYY-MM-DD) de un instante. */
export function bogotaDate(time: number): string {
  return new Date(time - 5 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** Medianoche de Colombia que sigue a `time` (fin del cupo diario). */
export function nextBogotaMidnight(time: number): number {
  const today = bogotaDate(time)
  return Date.parse(`${today}T00:00:00Z`) + 5 * 60 * 60 * 1000 + 24 * 60 * 60 * 1000
}

function startOf(time: unknown, iso: unknown): number | null {
  const seconds = typeof time === 'number' ? time : Number.NaN
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000
  const parsed = typeof iso === 'string' ? Date.parse(iso) : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

/** `errors` de API-Sports: [] o {} si no hay error; si no, el texto. */
function errorText(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const errors = payload.errors
  if (Array.isArray(errors)) {
    const parts = errors.map((item) => (isRecord(item) ? Object.values(item).join(' ') : String(item)))
    return parts.length > 0 ? parts.join(' · ') : null
  }
  if (isRecord(errors)) {
    const parts = Object.entries(errors).map(([key, value]) => `${key}: ${String(value)}`)
    return parts.length > 0 ? parts.join(' · ') : null
  }
  return null
}

/**
 * Tipo de error de API-Sports. Primero por la clave del campo `errors`
 * (rateLimit, requests, token, plan) y luego por el texto. El límite POR
 * MINUTO se revisa antes que el diario: su texto también dice "limit of
 * requests" y no debe bloquear el día entero.
 */
export function classify(message: string): ApiSportsCode {
  const lower = message.toLowerCase()
  if (/^ratelimit\b|rate ?limit|per minute|too many requests/.test(lower)) return 'APISPORTS_RATE_LIMITED'
  if (/^requests\b|request limit|limit for the day|per day|daily|quota/.test(lower)) return 'APISPORTS_LIMIT'
  if (/^token\b|application key|api ?key|not subscribed|suspended|account/.test(lower)) return 'APISPORTS_INVALID_KEY'
  if (/^plan\b|plan|subscription|upgrade|season/.test(lower)) return 'APISPORTS_PLAN'
  return 'APISPORTS_UNAVAILABLE'
}

/* ------------------------------------------------------------------ */
/* Cliente con cupo diario                                             */
/* ------------------------------------------------------------------ */

export interface Budget {
  /**
   * Reserva una consulta: 'ok', 'day' si se acabó el cupo propio del día o
   * 'minute' si ya se hicieron las consultas permitidas en el último minuto.
   */
  take(): Promise<'ok' | 'day' | 'minute'>
  /** Informa lo que la API dice que queda hoy. */
  report(remaining: number | null): Promise<void>
}

export async function apiSportsGet(
  env: ApiSportsEnv,
  sport: ApiSportsSport,
  path: string,
  params: Record<string, string>,
  budget: Budget,
): Promise<unknown[]> {
  const key = env.APISPORTS_KEY?.trim()
  if (!key) throw new ApiSportsError('APISPORTS_MISSING_KEY', 503, 'Falta el secreto APISPORTS_KEY en el Worker.')
  const slot = await budget.take()
  if (slot === 'day') throw new ApiSportsError('APISPORTS_LIMIT', 402, 'Cupo diario propio de API-Sports agotado (APISPORTS_DAILY_LIMIT).')
  if (slot === 'minute') {
    throw new ApiSportsError('APISPORTS_RATE_LIMITED', 429, 'Pausa de un minuto para no superar el límite por minuto de API-Sports.')
  }

  const url = new URL(`${HOSTS[sport]}/${path}`)
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
  let response: Response
  try {
    response = await fetch(url.toString(), { headers: { 'x-apisports-key': key, accept: 'application/json' } })
  } catch {
    throw new ApiSportsError('APISPORTS_UNAVAILABLE', 502, 'No se pudo conectar con API-Sports.')
  }

  const remainingHeader = Number.parseInt(response.headers.get('x-ratelimit-requests-remaining') ?? '', 10)
  await budget.report(Number.isFinite(remainingHeader) ? remainingHeader : null)

  if (response.status === 429) throw new ApiSportsError('APISPORTS_RATE_LIMITED', 429, 'API-Sports limitó las peticiones (429).', 429)
  if (response.status === 401 || response.status === 403) {
    throw new ApiSportsError('APISPORTS_INVALID_KEY', 401, 'La clave de API-Sports no es válida.', response.status)
  }
  if (!response.ok) throw new ApiSportsError('APISPORTS_UNAVAILABLE', 502, `API-Sports respondió ${response.status}.`, response.status)

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ApiSportsError('APISPORTS_UNAVAILABLE', 502, 'API-Sports no devolvió un JSON válido.', response.status)
  }
  // API-Sports informa los errores con HTTP 200 y el campo `errors`.
  const problem = errorText(payload)
  if (problem) {
    const code = classify(problem)
    const status = code === 'APISPORTS_LIMIT' || code === 'APISPORTS_PLAN' ? 402 : code === 'APISPORTS_INVALID_KEY' ? 401 : code === 'APISPORTS_RATE_LIMITED' ? 429 : 502
    // El texto de la API nunca incluye la clave, pero por si acaso:
    throw new ApiSportsError(code, status, problem.split(key).join('***').slice(0, 200), response.status)
  }
  if (Number.isFinite(remainingHeader) && remainingHeader <= REMAINING_RESERVE) {
    // Cupo casi agotado: se informa; el Worker decide la pausa.
    await budget.report(remainingHeader)
  }
  return isRecord(payload) && Array.isArray(payload.response) ? payload.response : []
}

/* ------------------------------------------------------------------ */
/* Normalización al formato de evento de The Odds API                  */
/* ------------------------------------------------------------------ */

interface Outcome {
  name: string
  price: number
  point?: number
}

interface NormalizedEvent {
  id: string
  sport_key: null
  sport_title: string
  commence_time: string
  home_team: string
  away_team: string
  provider: 'API-Sports'
  bookmakers: { key: string; title: string; markets: { key: string; outcomes: Outcome[] }[] }[]
}

interface MatchInfo {
  id: string
  start: number
  home: string
  away: string
  competition: string
}

/** Mercado interno de una apuesta de API-Sports (por id o por nombre). */
function betKind(sport: ApiSportsSport, bet: Json): string | null {
  const id = typeof bet.id === 'number' ? bet.id : Number.parseInt(String(bet.id ?? ''), 10)
  const name = normalize(text(bet.name) ?? '')
  if (sport === 'futbol') {
    if (id === 1 || name === 'match winner') return 'h2h'
    if (id === 5 || name === 'goals over under') return 'totals'
    if (id === 8 || name === 'both teams score') return 'btts'
    if (name === 'double chance') return 'double_chance'
    if (id === 45 || name === 'corners over under') return 'corners_totals'
    return null
  }
  if (name === 'home away' || name === 'moneyline' || name === 'match winner') return 'h2h'
  if (name === 'over under' || name === 'total points') return 'totals'
  return null
}

/** Convierte los valores de una apuesta a resultados; descarta lo que no entiende. */
function outcomes(kind: string, values: unknown, match: MatchInfo): Outcome[] {
  if (!Array.isArray(values)) return []
  const result: Outcome[] = []
  for (const raw of values) {
    if (!isRecord(raw)) continue
    const price = odd(raw.odd)
    const value = text(raw.value)
    if (price === null || !value) continue
    const v = normalize(value)
    if (kind === 'h2h') {
      if (v === 'home' || v === '1') result.push({ name: match.home, price })
      else if (v === 'away' || v === '2') result.push({ name: match.away, price })
      else if (v === 'draw' || v === 'x') result.push({ name: 'Draw', price })
    } else if (kind === 'totals' || kind === 'corners_totals') {
      const found = /^(over|under)\s+(\d+(?:\.\d+)?)$/i.exec(value.trim())
      if (!found) continue
      const point = Number.parseFloat(found[2])
      result.push({ name: found[1].toLowerCase() === 'over' ? 'Over' : 'Under', price, point })
    } else if (kind === 'btts') {
      if (v === 'yes') result.push({ name: 'Yes', price })
      else if (v === 'no') result.push({ name: 'No', price })
    } else if (kind === 'double_chance') {
      if (v === 'home draw' || v === '1x') result.push({ name: 'Home/Draw', price })
      else if (v === 'draw away' || v === 'x2') result.push({ name: 'Draw/Away', price })
    }
  }
  return result
}

function normalizeBookmakers(sport: ApiSportsSport, bookmakers: unknown, match: MatchInfo): NormalizedEvent['bookmakers'] {
  if (!Array.isArray(bookmakers)) return []
  const list: NormalizedEvent['bookmakers'] = []
  for (const bookmaker of bookmakers) {
    if (!isRecord(bookmaker) || !Array.isArray(bookmaker.bets)) continue
    const markets: { key: string; outcomes: Outcome[] }[] = []
    for (const bet of bookmaker.bets) {
      if (!isRecord(bet)) continue
      const kind = betKind(sport, bet)
      if (!kind) continue
      const parsed = outcomes(kind, bet.values, match)
      if (parsed.length > 0) markets.push({ key: kind, outcomes: parsed })
    }
    if (markets.length > 0) {
      list.push({ key: `apisports-${text(bookmaker.id) ?? list.length}`, title: text(bookmaker.name) ?? 'Casa', markets })
    }
  }
  return list
}

function toEvent(match: MatchInfo, bookmakers: NormalizedEvent['bookmakers']): NormalizedEvent {
  return {
    id: match.id,
    sport_key: null,
    sport_title: match.competition,
    commence_time: new Date(match.start).toISOString(),
    home_team: match.home,
    away_team: match.away,
    provider: 'API-Sports',
    bookmakers,
  }
}

function competitionName(league: unknown, country: unknown): string {
  const name = isRecord(league) ? text(league.name) : null
  const place = isRecord(country) ? text(country.name) : isRecord(league) ? text(league.country) : null
  if (!name) return 'Competición'
  return place && !/world|international/i.test(place) && !name.toLowerCase().includes(place.toLowerCase())
    ? `${name} · ${place}`
    : name
}

/* ------------------------------------------------------------------ */
/* Tableros por deporte y día                                          */
/* ------------------------------------------------------------------ */

function positiveInt(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback
}

/** Fútbol: partidos del día + hasta N páginas de cuotas, unidos por id. */
export interface Board {
  events: NormalizedEvent[]
  /** true si faltó alguna consulta (p. ej. límite por minuto): se guarda poco tiempo. */
  partial: boolean
}

async function footballBoard(env: ApiSportsEnv, date: string, budget: Budget): Promise<Board> {
  const fixtures = await apiSportsGet(env, 'futbol', 'fixtures', { date, timezone: TIMEZONE }, budget)
  const matches = new Map<string, MatchInfo>()
  for (const item of fixtures) {
    if (!isRecord(item) || !isRecord(item.fixture) || !isRecord(item.teams)) continue
    const fixture = item.fixture
    const status = isRecord(fixture.status) ? text(fixture.status.short) : null
    if (status && !NOT_STARTED.has(status)) continue
    const id = text(fixture.id)
    const start = startOf(fixture.timestamp, fixture.date)
    const home = isRecord(item.teams.home) ? text(item.teams.home.name) : null
    const away = isRecord(item.teams.away) ? text(item.teams.away.name) : null
    if (!id || start === null || !home || !away) continue
    matches.set(id, { id: `apisports-f-${id}`, start, home, away, competition: competitionName(item.league, null) })
  }
  if (matches.size === 0) return { events: [], partial: false }

  let partial = false
  const maxPages = positiveInt(env.APISPORTS_ODDS_PAGES, 2, 10)
  const events: NormalizedEvent[] = []
  for (let page = 1; page <= maxPages; page++) {
    let items: unknown[]
    try {
      items = await apiSportsGet(env, 'futbol', 'odds', { date, timezone: TIMEZONE, page: String(page) }, budget)
    } catch (error) {
      // Una página que falla no tumba las anteriores.
      if (page > 1 && events.length > 0) {
        partial = true
        break
      }
      throw error
    }
    for (const item of items) {
      if (!isRecord(item) || !isRecord(item.fixture)) continue
      const match = matches.get(text(item.fixture.id) ?? '')
      if (!match) continue
      const bookmakers = normalizeBookmakers('futbol', item.bookmakers, match)
      if (bookmakers.length > 0) events.push(toEvent(match, bookmakers))
    }
    if (items.length < 10) break // última página
  }
  return { events, partial }
}

const BASKETBALL_PRIORITY = [/\bnba\b/i, /euroleague/i, /\bacb\b|liga endesa/i, /\bncaa\b/i, /eurocup/i]

/** Baloncesto: partidos del día y cuotas de los más relevantes (una consulta por partido). */
async function basketballBoard(env: ApiSportsEnv, date: string, budget: Budget): Promise<Board> {
  const games = await apiSportsGet(env, 'baloncesto', 'games', { date, timezone: TIMEZONE }, budget)
  const matches: MatchInfo[] = []
  for (const item of games) {
    if (!isRecord(item) || !isRecord(item.teams)) continue
    const status = isRecord(item.status) ? text(item.status.short) : null
    if (status && !NOT_STARTED.has(status)) continue
    const id = text(item.id)
    const start = startOf(item.timestamp, item.date)
    const home = isRecord(item.teams.home) ? text(item.teams.home.name) : null
    const away = isRecord(item.teams.away) ? text(item.teams.away.name) : null
    if (!id || start === null || !home || !away) continue
    matches.push({ id: `apisports-b-${id}`, start, home, away, competition: competitionName(item.league, item.country) })
  }
  const rank = (match: MatchInfo) => {
    const index = BASKETBALL_PRIORITY.findIndex((pattern) => pattern.test(match.competition))
    return index === -1 ? BASKETBALL_PRIORITY.length : index
  }
  const chosen = matches
    .sort((a, b) => rank(a) - rank(b) || a.start - b.start)
    .slice(0, positiveInt(env.APISPORTS_BASKETBALL_GAMES, 4, 12))

  const events: NormalizedEvent[] = []
  let partial = false
  for (const match of chosen) {
    let items: unknown[]
    try {
      items = await apiSportsGet(env, 'baloncesto', 'odds', { game: match.id.replace('apisports-b-', '') }, budget)
    } catch (error) {
      const code = error instanceof ApiSportsError ? error.code : 'APISPORTS_UNAVAILABLE'
      if (code === 'APISPORTS_LIMIT' || code === 'APISPORTS_INVALID_KEY' || code === 'APISPORTS_RATE_LIMITED') {
        // Lo ya conseguido sirve; el resto se completa en la próxima consulta.
        if (events.length > 0 || code === 'APISPORTS_RATE_LIMITED') {
          partial = true
          break
        }
        throw error
      }
      partial = true
      continue
    }
    for (const item of items) {
      if (!isRecord(item)) continue
      const bookmakers = normalizeBookmakers('baloncesto', item.bookmakers, match)
      if (bookmakers.length > 0) events.push(toEvent(match, bookmakers))
    }
  }
  return { events, partial }
}

export function buildBoard(
  env: ApiSportsEnv,
  sport: ApiSportsSport,
  date: string,
  budget: Budget,
): Promise<Board> {
  return sport === 'futbol' ? footballBoard(env, date, budget) : basketballBoard(env, date, budget)
}

export function dailyLimit(env: ApiSportsEnv): number {
  return positiveInt(env.APISPORTS_DAILY_LIMIT, 90, 100_000)
}

export function perMinuteLimit(env: ApiSportsEnv): number {
  return positiveInt(env.APISPORTS_PER_MINUTE, 8, 1000)
}

/* ------------------------------------------------------------------ */
/* Diagnóstico (sin la clave)                                          */
/* ------------------------------------------------------------------ */

export interface DiagnosticStep {
  consulta: string
  http: number | null
  limites: Record<string, string | null>
  errores: string | null
  tipoError: ApiSportsCode | null
  resultados: number | null
  paginas: unknown
  muestra: unknown
}

/** Consulta cruda a API-Sports para el diagnóstico: nunca lanza ni incluye la clave. */
export async function diagnosticGet(
  env: ApiSportsEnv,
  sport: ApiSportsSport,
  path: string,
  params: Record<string, string>,
  budget: Budget,
): Promise<{ step: DiagnosticStep; response: unknown[] }> {
  const key = env.APISPORTS_KEY?.trim() ?? ''
  const consulta = `GET ${HOSTS[sport]}/${path}?${new URLSearchParams(params).toString()}`
  const empty: DiagnosticStep = { consulta, http: null, limites: {}, errores: null, tipoError: null, resultados: null, paginas: null, muestra: null }
  const slot = await budget.take()
  if (slot !== 'ok') {
    return {
      step: { ...empty, errores: slot === 'day' ? 'Cupo diario propio agotado (APISPORTS_DAILY_LIMIT).' : 'Pausa por límite por minuto propio (APISPORTS_PER_MINUTE).', tipoError: slot === 'day' ? 'APISPORTS_LIMIT' : 'APISPORTS_RATE_LIMITED' },
      response: [],
    }
  }
  let response: Response
  try {
    const url = new URL(`${HOSTS[sport]}/${path}`)
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
    response = await fetch(url.toString(), { headers: { 'x-apisports-key': key, accept: 'application/json' } })
  } catch (error) {
    return { step: { ...empty, errores: `Sin conexión: ${String(error).slice(0, 120)}`, tipoError: 'APISPORTS_UNAVAILABLE' }, response: [] }
  }
  const header = (name: string) => response.headers.get(name)
  const limites = {
    'x-ratelimit-requests-limit (día)': header('x-ratelimit-requests-limit'),
    'x-ratelimit-requests-remaining (día)': header('x-ratelimit-requests-remaining'),
    'X-RateLimit-Limit (minuto)': header('X-RateLimit-Limit'),
    'X-RateLimit-Remaining (minuto)': header('X-RateLimit-Remaining'),
  }
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    // Cuerpo no JSON: queda en null.
  }
  const problem = errorText(payload)
  const list = isRecord(payload) && Array.isArray(payload.response) ? payload.response : []
  return {
    step: {
      consulta,
      http: response.status,
      limites,
      errores: problem ? problem.split(key || '\u0000').join('***').slice(0, 300) : null,
      tipoError: problem ? classify(problem) : response.status === 429 ? 'APISPORTS_RATE_LIMITED' : null,
      resultados: isRecord(payload) && typeof payload.results === 'number' ? payload.results : list.length,
      paginas: isRecord(payload) ? (payload.paging ?? null) : null,
      muestra: summarize(path, list[0]),
    },
    response: list,
  }
}

/** Resumen corto del primer elemento (para ver la forma real de la respuesta). */
function summarize(path: string, item: unknown): unknown {
  if (!isRecord(item)) return null
  if (path === 'odds') {
    const bookmakers = Array.isArray(item.bookmakers) ? item.bookmakers.filter(isRecord) : []
    const first = bookmakers[0]
    const bets = first && Array.isArray(first.bets) ? first.bets.filter(isRecord) : []
    return {
      campos: Object.keys(item),
      fixture: isRecord(item.fixture) ? { id: item.fixture.id, date: item.fixture.date } : undefined,
      game: isRecord(item.game) ? { id: item.game.id } : undefined,
      casas: bookmakers.length,
      primeraCasa: first ? text(first.name) : null,
      apuestas: bets.slice(0, 12).map((bet) => ({
        id: bet.id,
        nombre: bet.name,
        valores: Array.isArray(bet.values) ? bet.values.slice(0, 4) : null,
      })),
    }
  }
  const fixture = isRecord(item.fixture) ? item.fixture : item
  const teams = isRecord(item.teams) ? item.teams : {}
  return {
    campos: Object.keys(item),
    id: fixture.id,
    fecha: fixture.date,
    timestamp: fixture.timestamp,
    estado: isRecord(fixture.status) ? fixture.status.short : null,
    liga: isRecord(item.league) ? item.league.name : null,
    local: isRecord(teams.home) ? teams.home.name : null,
    visitante: isRecord(teams.away) ? teams.away.name : null,
  }
}

/** Normaliza el resultado del diagnóstico de fútbol (para contar cuántos partidos saldrían). */
export function diagnosticFootballEvents(fixtures: unknown[], odds: unknown[]): number {
  const matches = new Map<string, MatchInfo>()
  for (const item of fixtures) {
    if (!isRecord(item) || !isRecord(item.fixture) || !isRecord(item.teams)) continue
    const status = isRecord(item.fixture.status) ? text(item.fixture.status.short) : null
    if (status && !NOT_STARTED.has(status)) continue
    const id = text(item.fixture.id)
    const start = startOf(item.fixture.timestamp, item.fixture.date)
    const home = isRecord(item.teams.home) ? text(item.teams.home.name) : null
    const away = isRecord(item.teams.away) ? text(item.teams.away.name) : null
    if (id && start !== null && home && away) matches.set(id, { id, start, home, away, competition: '' })
  }
  let count = 0
  for (const item of odds) {
    if (!isRecord(item) || !isRecord(item.fixture)) continue
    const match = matches.get(text(item.fixture.id) ?? '')
    if (match && normalizeBookmakers('futbol', item.bookmakers, match).length > 0) count += 1
  }
  return count
}

export interface AccountStatus {
  consulta: string
  http: number | null
  errores: string | null
  /** Solo datos del plan: nunca nombre ni correo de la cuenta. */
  suscripcion: { plan: string | null; activa: boolean | null; vence: string | null } | null
  peticiones: { hoy: number | null; limiteDia: number | null } | null
}

/**
 * GET /status de API-Sports: estado del plan y peticiones del día. Según la
 * documentación de API-Sports no cuenta en el cupo diario, por eso no pasa por
 * el presupuesto. Descarta los datos personales de la cuenta.
 */
export async function accountStatus(env: ApiSportsEnv, sport: ApiSportsSport): Promise<AccountStatus> {
  const key = env.APISPORTS_KEY?.trim() ?? ''
  const consulta = `GET ${HOSTS[sport]}/status`
  let response: Response
  try {
    response = await fetch(`${HOSTS[sport]}/status`, { headers: { 'x-apisports-key': key, accept: 'application/json' } })
  } catch (error) {
    return { consulta, http: null, errores: `Sin conexión: ${String(error).slice(0, 120)}`, suscripcion: null, peticiones: null }
  }
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    // Cuerpo no JSON.
  }
  const problem = errorText(payload)
  const data = isRecord(payload) && isRecord(payload.response) ? payload.response : null
  const subscription = data && isRecord(data.subscription) ? data.subscription : null
  const requests = data && isRecord(data.requests) ? data.requests : null
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  return {
    consulta,
    http: response.status,
    errores: problem ? problem.split(key || '\u0000').join('***').slice(0, 300) : null,
    suscripcion: subscription
      ? {
          plan: typeof subscription.plan === 'string' ? subscription.plan : null,
          activa: typeof subscription.active === 'boolean' ? subscription.active : null,
          vence: typeof subscription.end === 'string' ? subscription.end : null,
        }
      : null,
    peticiones: requests ? { hoy: num(requests.current), limiteDia: num(requests.limit_day) } : null,
  }
}

/* ------------------------------------------------------------------ */
/* Investigación previa (predictions de API-Football)                  */
/* ------------------------------------------------------------------ */

/** Consultas del día que se reservan para los tableros de cuotas. */
export const RESEARCH_RESERVE = 30
/** Investigación de un partido: 24 h (forma y H2H no cambian antes del partido). */
export const RESEARCH_TTL = 24 * 60 * 60

function numberOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseFloat(value.replace('%', '').replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function pathOf(value: unknown, ...keys: string[]): unknown {
  let current = value
  for (const key of keys) {
    if (!isRecord(current)) return null
    current = current[key]
  }
  return current
}

export interface ResearchTeam {
  name: string
  form: string
  last5: { goalsFor: number | null; goalsAgainst: number | null; games: number | null }
  season: { played: number | null; goalsForAvg: number | null; goalsAgainstAvg: number | null }
}

export interface ResearchPayload {
  fixture: string
  home: ResearchTeam
  away: ResearchTeam
  h2h: { date: string; home: string; away: string; homeGoals: number; awayGoals: number }[]
  percent: { home: number; draw: number; away: number } | null
}

function researchTeam(team: unknown): ResearchTeam | null {
  const name = text(pathOf(team, 'name'))
  if (!name) return null
  const form = text(pathOf(team, 'league', 'form')) ?? ''
  return {
    name,
    // Solo los últimos 5 de la temporada (W/D/L).
    form: form.replace(/[^WDL]/gi, '').slice(-5).toUpperCase(),
    last5: {
      goalsFor: numberOf(pathOf(team, 'last_5', 'goals', 'for', 'total')),
      goalsAgainst: numberOf(pathOf(team, 'last_5', 'goals', 'against', 'total')),
      games: numberOf(pathOf(team, 'last_5', 'played')) ?? (form ? Math.min(5, form.replace(/[^WDL]/gi, '').length) : null),
    },
    season: {
      played: numberOf(pathOf(team, 'league', 'fixtures', 'played', 'total')),
      goalsForAvg: numberOf(pathOf(team, 'league', 'goals', 'for', 'average', 'total')),
      goalsAgainstAvg: numberOf(pathOf(team, 'league', 'goals', 'against', 'average', 'total')),
    },
  }
}

/**
 * Respuesta compacta de /predictions?fixture=ID: forma, promedios, H2H
 * terminados (máx. 5) y el % 1X2 de API-Sports. Null si no trae equipos.
 */
export function normalizePrediction(fixture: string, item: unknown): ResearchPayload | null {
  const home = researchTeam(pathOf(item, 'teams', 'home'))
  const away = researchTeam(pathOf(item, 'teams', 'away'))
  if (!home || !away) return null
  const h2hRaw = pathOf(item, 'h2h')
  const h2h = (Array.isArray(h2hRaw) ? h2hRaw : [])
    .map((game) => {
      const homeGoals = numberOf(pathOf(game, 'goals', 'home'))
      const awayGoals = numberOf(pathOf(game, 'goals', 'away'))
      const homeName = text(pathOf(game, 'teams', 'home', 'name'))
      const awayName = text(pathOf(game, 'teams', 'away', 'name'))
      const date = text(pathOf(game, 'fixture', 'date')) ?? ''
      if (homeGoals === null || awayGoals === null || !homeName || !awayName) return null
      return { date, home: homeName, away: awayName, homeGoals, awayGoals }
    })
    .filter((game): game is ResearchPayload['h2h'][number] => game !== null)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, 5)
  const percentHome = numberOf(pathOf(item, 'predictions', 'percent', 'home'))
  const percentDraw = numberOf(pathOf(item, 'predictions', 'percent', 'draw'))
  const percentAway = numberOf(pathOf(item, 'predictions', 'percent', 'away'))
  const percent =
    percentHome !== null && percentDraw !== null && percentAway !== null && percentHome + percentDraw + percentAway > 0
      ? { home: percentHome / 100, draw: percentDraw / 100, away: percentAway / 100 }
      : null
  return { fixture, home, away, h2h, percent }
}

/* ------------------------------------------------------------------ */
/* Resultado de un partido por id (liquidación de parleys)             */
/* ------------------------------------------------------------------ */

/** Resultado final guardado 30 días (no cambia); sin terminar, 20 minutos. */
export const RESULT_FINAL_TTL = 30 * 24 * 60 * 60
export const RESULT_OPEN_TTL = 20 * 60

const FINISHED = { futbol: new Set(['FT', 'AET', 'PEN']), baloncesto: new Set(['FT', 'AOT']) }
const CALLED_OFF = new Set(['PST', 'CANC', 'ABD', 'AWD', 'WO', 'SUSP', 'INT'])

export interface ResultPayload {
  id: string
  sport: ApiSportsSport
  home: string
  away: string
  start: string | null
  status: 'finished' | 'live' | 'upcoming' | 'postponed'
  /** Fútbol: marcador del tiempo reglamentario (90'); baloncesto: total con prórrogas. */
  homeScore: number | null
  awayScore: number | null
  /** Código corto de API-Sports (FT, AET, PEN, NS…). */
  short: string | null
}

function scoreOf(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

/**
 * Respuesta compacta de /fixtures?id= (fútbol) o /games?id= (baloncesto).
 * Null si no trae equipos.
 */
export function normalizeResult(sport: ApiSportsSport, id: string, item: unknown): ResultPayload | null {
  if (!isRecord(item) || !isRecord(item.teams)) return null
  const home = isRecord(item.teams.home) ? text(item.teams.home.name) : null
  const away = isRecord(item.teams.away) ? text(item.teams.away.name) : null
  if (!home || !away) return null
  const info = sport === 'futbol' && isRecord(item.fixture) ? item.fixture : item
  const short = isRecord(info.status) ? text(info.status.short) : null
  const start = startOf(info.timestamp, info.date)
  let homeScore: number | null
  let awayScore: number | null
  if (sport === 'futbol') {
    const goals = isRecord(item.goals) ? item.goals : {}
    homeScore = scoreOf(goals.home)
    awayScore = scoreOf(goals.away)
    // Las apuestas se liquidan con el tiempo reglamentario: con prórroga o
    // penales se usa el marcador del minuto 90 (score.fulltime).
    const fulltime = isRecord(item.score) && isRecord(item.score.fulltime) ? item.score.fulltime : null
    if ((short === 'AET' || short === 'PEN') && fulltime && scoreOf(fulltime.home) !== null && scoreOf(fulltime.away) !== null) {
      homeScore = scoreOf(fulltime.home)
      awayScore = scoreOf(fulltime.away)
    }
  } else {
    const scores = isRecord(item.scores) ? item.scores : {}
    homeScore = isRecord(scores.home) ? scoreOf(scores.home.total) : null
    awayScore = isRecord(scores.away) ? scoreOf(scores.away.total) : null
  }
  const status: ResultPayload['status'] =
    short && FINISHED[sport].has(short)
      ? 'finished'
      : short && CALLED_OFF.has(short)
        ? 'postponed'
        : !short || NOT_STARTED.has(short)
          ? 'upcoming'
          : 'live'
  const finished = status === 'finished' && homeScore !== null && awayScore !== null
  return {
    id,
    sport,
    home,
    away,
    start: start === null ? null : new Date(start).toISOString(),
    status: status === 'finished' && !finished ? 'live' : status,
    homeScore,
    awayScore,
    short,
  }
}
