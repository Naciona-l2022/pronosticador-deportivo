import { exampleSelections } from '../data/builderSelections'
import type {
  DataSourceLabel,
  FormResult,
  LegResearch,
  Market,
  MarketConsensus,
  OddsProviderLabel,
  ParleyLeg,
  Sport,
} from '../types'
import { normalizeText } from '../utils/format'
import { SPORTS_META, SUPPORTED_MARKETS, SPORT_ORDER } from '../utils/parley'
import { addDays, bogotaDateKey, bogotaMidnight } from '../utils/week'
import {
  OddsProxyError,
  clearOddsBlock,
  currentOddsBlock,
  oddsErrorMessage,
  oddsProxyEnabled,
  oddsProviders,
  oddsProxyGet,
  type OddsProvider,
  type OddsProxyResult,
  oddsWindowStart,
} from './oddsProxy'

const FALLBACK_SOURCE: DataSourceLabel = 'Simulado / Respaldo'
const REAL_SOURCE: DataSourceLabel = 'API deportiva'
const REQUEST_TIMEOUT_MS = 8000

/** Caché de la sesión: evita gastar peticiones de la API en cada recarga. */
const CACHE_STORAGE_KEY = 'pronosticador-pro:sports-data:v5'
const CACHE_TTL_MS = 30 * 60 * 1000
/** Tras un fallo de la API se reintenta pronto, pero no en cada clic. */
const FALLBACK_RETRY_MS = 60 * 1000
/** Con cuotas guardadas (sin créditos) se vuelve a mirar cada 10 min. */
const CACHED_ODDS_RETRY_MS = 10 * 60 * 1000
/** Última jornada con cuotas reales, por dispositivo (respaldo si el Worker falla). */
const LAST_GOOD_STORAGE_KEY = 'ganaplay:last-odds:v1'
const LAST_GOOD_MAX_AGE_MS = 36 * 60 * 60 * 1000

/* -------------------------------------------------------------------------- */
/*                         Configuración de The Odds API                      */
/* -------------------------------------------------------------------------- */

/**
 * Partidos por liga que se convierten en selecciones. No cuesta créditos:
 * The Odds API cobra por liga y mercado, no por partido.
 */
const MAX_EVENTS_PER_LEAGUE = 12
/**
 * Competiciones con cuotas por carga y deporte. Se eligen entre TODAS las
 * activas de la API que tienen partidos hoy o mañana (consulta gratuita), no
 * de una lista fija. Cada una cuesta créditos de /odds (mercados × regiones).
 */
const MAX_LEAGUES: Record<Sport, number> = { futbol: 4, baloncesto: 2, tenis: 2 }
/** Solo las primeras de fútbol piden también goles (totals): las demás, 1x2. */
const SOCCER_TOTALS_LEAGUES = 2
/** Orden de preferencia en fútbol (ligas y copas); el resto, por cantidad de partidos. */
const SOCCER_PREFERRED = [
  'soccer_epl',
  'soccer_spain_la_liga',
  'soccer_italy_serie_a',
  'soccer_germany_bundesliga',
  'soccer_uefa_champs_league',
  'soccer_france_ligue_one',
  'soccer_uefa_europa_league',
  'soccer_spain_copa_del_rey',
  'soccer_italy_coppa_italia',
  'soccer_germany_dfb_pokal',
  'soccer_france_coupe_de_france',
  'soccer_england_efl_cup',
  'soccer_fa_cup',
  'soccer_uefa_europa_conference_league',
  'soccer_uefa_nations_league',
  'soccer_portugal_primeira_liga',
  'soccer_netherlands_eredivisie',
  'soccer_efl_champ',
  'soccer_usa_mls',
  'soccer_mexico_ligamx',
]
/**
 * Sudamérica (claves válidas de /v4/sports). Colombia no existe en The Odds
 * API: su agenda sale de ESPN en el centro de partidos, sin cuotas.
 */
const SOCCER_SOUTH_AMERICA = [
  'soccer_conmebol_copa_libertadores',
  'soccer_conmebol_copa_sudamericana',
  'soccer_argentina_primera_division',
  'soccer_brazil_campeonato',
  'soccer_brazil_serie_b',
  'soccer_chile_campeonato',
]
const BASKETBALL_PREFERRED = ['basketball_nba', 'basketball_euroleague', 'basketball_ncaab']
/** Grupo de /v4/sports para cada deporte de la app. */
const SPORT_GROUPS: Record<Sport, string> = {
  futbol: 'Soccer',
  baloncesto: 'Basketball',
  tenis: 'Tennis',
}
/** Línea de goles de referencia para desempatar entre casas. */
const REFERENCE_GOALS_LINE = 2.5
const REFERENCE_CORNERS_LINE = 9.5

/** Mercados que The Odds API entrega en su endpoint principal, por deporte. */
const ODDS_MARKETS: Record<Sport, string> = {
  futbol: 'h2h,totals',
  baloncesto: 'h2h',
  tenis: 'h2h',
}

const kickoffFormatter = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Bogota',
})

/* -------------------------------------------------------------------------- */
/*                                   Tipos                                    */
/* -------------------------------------------------------------------------- */

/** Resultado de la capa de datos, con procedencia explícita por selección. */
export interface SportsDataSnapshot {
  selections: ParleyLeg[]
  /** Solo es true si absolutamente todas las selecciones vienen de la API. */
  esDatoReal: boolean
  fuenteDato: DataSourceLabel
  realCount: number
  fallbackCount: number
  esMixto: boolean
  /** Explicación del respaldo, sin exponer claves ni URLs sensibles. */
  motivo: string | null
  /** Momento de la consulta original a la API (o del respaldo). */
  fetchedAt: string
  /** true si el resultado se sirvió desde la caché de la sesión. */
  desdeCache: boolean
  /** Peticiones restantes del plan de la API, si la API lo informa. */
  peticionesRestantes: number | null
  /**
   * true si las cuotas reales vienen de la copia guardada (la API no tiene
   * créditos o no respondió). Las cuotas pueden haber cambiado.
   */
  cuotasEnCache?: boolean
  /** Cuándo se guardaron esas cuotas (ISO). */
  cacheGuardadoEn?: string | null
}

/**
 * Origen de las cuotas. The Odds API siempre pasa por el Worker (/api/odds):
 * la clave no está en el navegador. `apiUrl` solo se usa con una API propia
 * (adaptador genérico, sin clave en el frontend).
 */
interface ApiConfig {
  mode: 'odds-proxy' | 'generic' | 'off'
  apiUrl: string
}

interface CachedEntry {
  version: 4
  source: string
  savedAt: number
  snapshot: SportsDataSnapshot
}

class SportsApiError extends Error {
  /** Código HTTP, si la API respondió. */
  readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

/** 404/422: competición sin datos o consulta no válida para ella. Se ignora en silencio. */
function isIgnorableLeagueError(error: unknown): boolean {
  return (
    (error instanceof SportsApiError || error instanceof OddsProxyError) &&
    (error.status === 404 || error.status === 422)
  )
}

/** Créditos agotados, clave inválida/ausente o límite: no tiene sentido seguir pidiendo. */
function isQuotaError(error: unknown): boolean {
  return (
    error instanceof OddsProxyError &&
    (error.code === 'OUT_OF_USAGE_CREDITS' ||
      error.code === 'INVALID_KEY' ||
      error.code === 'MISSING_KEY' ||
      error.code === 'RATE_LIMITED' ||
      error.status === 401 ||
      error.status === 402 ||
      error.status === 429)
  )
}

/* -------------------------------------------------------------------------- */
/*                                Utilidades                                  */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Solo se aceptan URLs http(s) para imágenes externas. */
function asHttpUrl(value: unknown): string | null {
  const text = asText(value)
  if (!text) return null
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readConfig(): ApiConfig {
  const apiUrl = (import.meta.env.VITE_SPORTS_API_URL ?? '').trim().replace(/\/+$/, '')
  // Sin URL o con la de The Odds API: cuotas vía el Worker (clave en el servidor).
  if (!apiUrl || isOddsApi(apiUrl)) {
    return { mode: oddsProxyEnabled() ? 'odds-proxy' : 'off', apiUrl: '/api/odds' }
  }
  return { mode: 'generic', apiUrl }
}

/** Hash corto y no reversible para invalidar la caché si cambia la clave. */
function hashText(value: string): string {
  let hash = 5381
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0
  }
  return (hash >>> 0).toString(36)
}

function cacheSource(config: ApiConfig): string {
  return `${config.mode}:${config.apiUrl}#${hashText(config.apiUrl)}`
}

function isOddsApi(apiUrl: string): boolean {
  try {
    return new URL(apiUrl).hostname.endsWith('the-odds-api.com')
  } catch {
    return false
  }
}

function roundOdds(value: number): number {
  return Math.round((value + 1e-9) * 100) / 100
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle]
}

function roundPercent(value: number): number {
  return Math.round((value + 1e-9) * 10) / 10
}

/**
 * Consenso de una selección a partir de los precios reales de cada casa.
 * `marketMedians` son las cuotas medianas de todos los resultados del mercado
 * (por ejemplo local, visitante y empate). Si falta alguno, no se calcula margen.
 */
function buildConsensus(
  prices: number[],
  marketMedians: number[] | null,
): MarketConsensus {
  const cuotaMediana = roundOdds(median(prices))
  const mejorCuota = Math.max(...prices)
  const peorCuota = Math.min(...prices)
  const overround = marketMedians
    ? marketMedians.reduce((total, odds) => total + 1 / odds, 0)
    : null
  const validOverround = overround !== null && overround > 1 ? overround : null

  return {
    casas: prices.length,
    cuotaMediana,
    mejorCuota: roundOdds(mejorCuota),
    peorCuota: roundOdds(peorCuota),
    dispersion: roundPercent(((mejorCuota - peorCuota) / cuotaMediana) * 100),
    ventajaMejorCuota: roundPercent((mejorCuota / cuotaMediana - 1) * 100),
    margenMercado: validOverround === null ? null : roundPercent((validOverround - 1) * 100),
    probabilidadSinMargen:
      validOverround === null
        ? null
        : roundPercent((1 / cuotaMediana / validOverround) * 100),
  }
}

function isValidOdds(value: number): boolean {
  return Number.isFinite(value) && value >= 1.01 && value <= 1000
}

function cloneResearch(research: LegResearch | null): LegResearch | null {
  if (!research) return null
  return {
    racha: [...research.racha],
    promedioClave: { ...research.promedioClave },
    contexto: research.contexto,
    conclusion: research.conclusion,
  }
}

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} y ${labels[labels.length - 1]}`
}

/* -------------------------------------------------------------------------- */
/*                            Respaldo y snapshots                            */
/* -------------------------------------------------------------------------- */

/** Datos locales de respaldo: se copian para no compartir referencias mutables. */
function buildFallbackSelections(): ParleyLeg[] {
  return exampleSelections.map((selection) => ({
    ...selection,
    investigacion: cloneResearch(selection.investigacion),
    esDatoReal: false,
    fuenteDato: FALLBACK_SOURCE,
  }))
}

function buildSnapshot(
  selections: ParleyLeg[],
  realCount: number,
  motivo: string | null,
  peticionesRestantes: number | null = null,
): SportsDataSnapshot {
  const fallbackCount = selections.length - realCount
  const esDatoReal = realCount > 0 && fallbackCount === 0

  return {
    selections,
    esDatoReal,
    fuenteDato: esDatoReal ? REAL_SOURCE : FALLBACK_SOURCE,
    realCount,
    fallbackCount,
    esMixto: realCount > 0 && fallbackCount > 0,
    motivo,
    fetchedAt: new Date().toISOString(),
    desdeCache: false,
    peticionesRestantes,
  }
}

function fallbackSnapshot(
  motivo: string,
  peticionesRestantes: number | null = null,
): SportsDataSnapshot {
  return buildSnapshot(buildFallbackSelections(), 0, motivo, peticionesRestantes)
}

/**
 * Completa con respaldo solo los pares deporte + mercado que la API no cubrió.
 * Así nunca se mezclan cuotas reales y simuladas del mismo mercado y deporte.
 */
function mergeWithFallback(realSelections: ParleyLeg[]): {
  selections: ParleyLeg[]
  fallbackCount: number
} {
  const covered = new Set(
    realSelections.map((selection) => `${selection.sport}|${selection.market}`),
  )
  const fallback = buildFallbackSelections().filter(
    (selection) => !covered.has(`${selection.sport}|${selection.market}`),
  )
  return { selections: [...realSelections, ...fallback], fallbackCount: fallback.length }
}

/* -------------------------------------------------------------------------- */
/*                                Peticiones                                  */
/* -------------------------------------------------------------------------- */

function describeError(error: unknown): string {
  if (error instanceof SportsApiError || error instanceof OddsProxyError) return error.message
  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'La API no respondió a tiempo'
  }
  return 'No fue posible conectar con la API'
}

function statusMessage(status: number): string {
  // The Odds API responde 401 tanto por clave inválida como por créditos
  // agotados; el detalle (error_code) lo interpreta oddsProxy.
  return oddsErrorMessage(null, status)
}

async function requestJson(
  url: URL,
  headers: Record<string, string> = {},
): Promise<{ data: unknown; remaining: number | null }> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', ...headers },
      signal: controller.signal,
    })
    const remainingHeader = response.headers.get('x-requests-remaining')
    const remainingValue =
      remainingHeader === null ? Number.NaN : Number.parseFloat(remainingHeader)
    const remaining = Number.isFinite(remainingValue) ? remainingValue : null

    if (!response.ok) throw new SportsApiError(statusMessage(response.status), response.status)

    try {
      return { data: await response.json(), remaining }
    } catch {
      throw new SportsApiError('La API no devolvió un JSON válido')
    }
  } finally {
    window.clearTimeout(timeout)
  }
}

/* -------------------------------------------------------------------------- */
/*                           Adaptador The Odds API                           */
/* -------------------------------------------------------------------------- */

interface OddsSport {
  key: string
  group: string
}

interface LeagueRequest {
  sport: Sport
  key: string
}

function parseActiveSports(payload: unknown): OddsSport[] {
  if (!Array.isArray(payload)) return []
  return payload.flatMap((item) => {
    if (!isRecord(item) || item.active !== true || item.has_outrights === true) return []
    const key = asText(item.key)
    const group = asText(item.group)
    return key && group ? [{ key, group }] : []
  })
}

/**
 * Ventana de partidos: desde ahora hasta el final de MAÑANA en hora de
 * Colombia (America/Bogota).
 */
function selectionWindow(now: number): { from: number; to: number } {
  return { from: now, to: bogotaMidnight(addDays(bogotaDateKey(now), 2)) }
}

/** ISO sin milisegundos, como lo pide The Odds API. */
function apiTime(time: number): string {
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** Consultas /events simultáneas (evita el 429 por ráfaga). */
const EVENTS_BATCH = 3

/**
 * Partidos de una liga en la ventana (/events es gratis). 0 si la API dice
 * 404/422 (competición sin datos); null si no se pudo saber (red, 429…).
 */
async function countEventsInWindow(
  key: string,
  window: { from: number; to: number },
  cacheOnly: boolean,
): Promise<number | null> {
  try {
    const { data } = await oddsProxyGet(
      `sports/${key}/events`,
      {
        dateFormat: 'iso',
        commenceTimeFrom: oddsWindowStart(window.from),
        commenceTimeTo: apiTime(window.to),
      },
      { cacheOnly },
    )
    if (!Array.isArray(data)) return 0
    // La copia guardada puede traer partidos ya jugados: solo cuentan los de la ventana.
    return data.filter((item) => {
      const start = isRecord(item) ? Date.parse(String(item.commence_time)) : Number.NaN
      return Number.isFinite(start) && start >= window.from && start < window.to
    }).length
  } catch (error) {
    return isIgnorableLeagueError(error) ? 0 : null
  }
}

/** Cuenta los partidos de hoy/mañana de todas las competiciones, de a pocas. */
async function countAllEvents(
  keys: string[],
  window: { from: number; to: number },
  cacheOnly: boolean,
): Promise<Map<string, number | null>> {
  const counts = new Map<string, number | null>()
  for (let index = 0; index < keys.length; index += EVENTS_BATCH) {
    const batch = keys.slice(index, index + EVENTS_BATCH)
    const values = await Promise.all(batch.map((key) => countEventsInWindow(key, window, cacheOnly)))
    batch.forEach((key, position) => counts.set(key, values[position]))
  }
  return counts
}

/** Orden de un deporte: preferidas primero (en su orden), luego más partidos. */
function rankLeagues(keys: string[], preferred: string[], counts: Map<string, number | null>): string[] {
  const rank = (key: string) => {
    const position = preferred.indexOf(key)
    return position === -1 ? preferred.length : position
  }
  return [...keys].sort(
    (left, right) =>
      rank(left) - rank(right) || (counts.get(right) ?? 0) - (counts.get(left) ?? 0) || left.localeCompare(right),
  )
}

/**
 * Elige, por deporte, las competiciones activas con partidos HOY o MAÑANA
 * (hora de Colombia) entre todas las de la API: ligas, copas nacionales y de
 * liga, torneos internacionales. Las que devuelven vacío, 404 o 422 se
 * descartan sin afectar al resto. Si /events no responde para ninguna, se
 * usan las preferidas activas para no quedarse sin cuotas.
 */
async function planLeagues(
  active: OddsSport[],
  window: { from: number; to: number },
  cacheOnly = false,
): Promise<LeagueRequest[]> {
  const keysBySport = Object.fromEntries(
    SPORT_ORDER.map((sport) => [
      sport,
      active.filter((item) => item.group === SPORT_GROUPS[sport]).map((item) => item.key),
    ]),
  ) as Record<Sport, string[]>
  const counts = await countAllEvents(SPORT_ORDER.flatMap((sport) => keysBySport[sport]), window, cacheOnly)
  const unknownAll = [...counts.values()].every((count) => count === null)

  const preferred: Record<Sport, string[]> = {
    // Sudamérica primero: si tiene jornada con cuotas, entra siempre.
    futbol: [...SOCCER_SOUTH_AMERICA, ...SOCCER_PREFERRED],
    baloncesto: BASKETBALL_PREFERRED,
    tenis: keysBySport.tenis.filter((key) => key.startsWith('tennis_atp')).concat(
      keysBySport.tenis.filter((key) => key.startsWith('tennis_wta')),
    ),
  }

  return SPORT_ORDER.flatMap((sport) => {
    const ranked = rankLeagues(keysBySport[sport], preferred[sport], counts)
    const withEvents = unknownAll
      ? ranked.filter((key) => preferred[sport].includes(key))
      : ranked.filter((key) => (counts.get(key) ?? 0) > 0)
    return withEvents.slice(0, MAX_LEAGUES[sport]).map((key) => ({ sport, key }))
  })
}

function formatPoint(point: number): string {
  return Number.isInteger(point) ? point.toFixed(1) : String(point)
}

/**
 * Convierte un evento de The Odds API en selecciones con cuota real.
 * Usa la cuota mediana entre casas. No hay estadísticas: investigacion = null.
 */
function eventToSelections(sport: Sport, raw: unknown, now: number): ParleyLeg[] {
  if (!isRecord(raw)) return []

  const eventId = asText(raw.id)
  const leagueKey = asText(raw.sport_key) ?? undefined
  const home = asText(raw.home_team)
  const away = asText(raw.away_team)
  const competition = asText(raw.sport_title) ?? SPORTS_META[sport].label
  const commence = asText(raw.commence_time)
  const start = commence ? Date.parse(commence) : Number.NaN
  if (!eventId || !home || !away || !Number.isFinite(start)) return []
  // Solo partidos por jugar de hoy o mañana (hora de Colombia).
  const window = selectionWindow(now)
  if (start < window.from || start >= window.to) return []
  if (!Array.isArray(raw.bookmakers)) return []
  // Partidos normalizados por el Worker desde API-Sports (respaldo).
  const provider: OddsProviderLabel = raw.provider === 'API-Sports' ? 'API-Sports' : 'The Odds API'

  const h2h = new Map<string, number[]>()
  const totals = new Map<number, { over: number[]; under: number[] }>()
  // Mercados que solo entrega API-Sports: Tiros de Esquina, Ambos Marcan y Doble oportunidad.
  const corners = new Map<number, { over: number[]; under: number[] }>()
  const btts = { yes: [] as number[], no: [] as number[] }
  const doubleChance = { home: [] as number[], away: [] as number[] }

  for (const bookmaker of raw.bookmakers) {
    if (!isRecord(bookmaker) || !Array.isArray(bookmaker.markets)) continue
    for (const market of bookmaker.markets) {
      if (!isRecord(market) || !Array.isArray(market.outcomes)) continue
      const marketKey = asText(market.key)
      for (const outcome of market.outcomes) {
        if (!isRecord(outcome)) continue
        const name = asText(outcome.name)
        const price = asNumber(outcome.price)
        if (!name || price === null || !isValidOdds(price)) continue

        if (marketKey === 'h2h') {
          h2h.set(name, [...(h2h.get(name) ?? []), price])
        } else if (marketKey === 'totals' || marketKey === 'corners_totals') {
          const point = asNumber(outcome.point)
          if (point === null) continue
          const target = marketKey === 'totals' ? totals : corners
          const entry = target.get(point) ?? { over: [], under: [] }
          if (name === 'Over') entry.over.push(price)
          else if (name === 'Under') entry.under.push(price)
          target.set(point, entry)
        } else if (marketKey === 'btts') {
          if (name === 'Yes') btts.yes.push(price)
          else if (name === 'No') btts.no.push(price)
        } else if (marketKey === 'double_chance') {
          if (name === 'Home/Draw') doubleChance.home.push(price)
          else if (name === 'Draw/Away') doubleChance.away.push(price)
        }
      }
    }
  }

  const event = `${home} vs ${away}`
  const kickoff = kickoffFormatter.format(new Date(start))
  const selections: ParleyLeg[] = []

  // Gana: el favorito según la cuota mediana entre casas.
  const sides = [home, away]
    .map((team) => ({ team, prices: h2h.get(team) ?? [] }))
    .filter((side) => side.prices.length > 0)
    .map((side) => ({ ...side, odds: roundOdds(median(side.prices)) }))
    .sort((left, right) => left.odds - right.odds)
  const favorite = sides[0]
  // Margen h2h: fútbol necesita local, visitante y empate; el resto, dos lados.
  const h2hOutcomes = sport === 'futbol' ? [home, away, 'Draw'] : [home, away]
  const h2hMedians = h2hOutcomes.every((name) => (h2h.get(name)?.length ?? 0) > 0)
    ? h2hOutcomes.map((name) => median(h2h.get(name) ?? []))
    : null
  if (favorite && isValidOdds(favorite.odds)) {
    selections.push({
      id: `odds-${eventId}-gana`,
      sport,
      competition,
      event,
      market: 'Gana',
      line: 'ML',
      selection: favorite.team,
      odds: favorite.odds,
      note: `Cuota mediana de ${favorite.prices.length} ${
        favorite.prices.length === 1 ? 'casa' : 'casas'
      } · ${kickoff}`,
      investigacion: null,
      inicio: new Date(start).toISOString(),
      eventoId: eventId,
      ligaKey: leagueKey,
      consenso: buildConsensus(favorite.prices, h2hMedians),
      esDatoReal: true,
      fuenteDato: REAL_SOURCE,
    })
  }

  const providerNote = provider === 'API-Sports' ? ' · API-Sports' : ''
  const booksNote = (books: number) => `Cuota mediana de ${books} ${books === 1 ? 'casa' : 'casas'}${providerNote} · ${kickoff}`
  const leg = (
    suffix: string,
    market: ParleyLeg['market'],
    line: string,
    selection: string,
    odds: number,
    prices: number[],
    medians: number[] | null,
  ): ParleyLeg => ({
    id: `odds-${eventId}-${suffix}`,
    sport,
    competition,
    event,
    market,
    line,
    selection,
    odds,
    note: booksNote(prices.length),
    investigacion: null,
    inicio: new Date(start).toISOString(),
    eventoId: eventId,
    ligaKey: leagueKey,
    consenso: buildConsensus(prices, medians),
    esDatoReal: true,
    fuenteDato: REAL_SOURCE,
  })

  /** Línea con más casas (y más cercana a la de referencia) y el lado más probable. */
  const bestTotal = (map: Map<number, { over: number[]; under: number[] }>, reference: number) => {
    const best = [...map.entries()]
      .filter(([, entry]) => entry.over.length > 0 && entry.under.length > 0)
      .sort(([leftPoint, left], [rightPoint, right]) => {
        const depth =
          Math.min(right.over.length, right.under.length) - Math.min(left.over.length, left.under.length)
        if (depth !== 0) return depth
        return Math.abs(leftPoint - reference) - Math.abs(rightPoint - reference)
      })[0]
    if (!best) return null
    const [point, entry] = best
    const over = roundOdds(median(entry.over))
    const under = roundOdds(median(entry.under))
    const pickOver = over <= under
    return {
      line: `${pickOver ? 'Más' : 'Menos'} de ${formatPoint(point)}`,
      odds: pickOver ? over : under,
      prices: pickOver ? entry.over : entry.under,
      medians: [median(entry.over), median(entry.under)],
    }
  }

  if (sport === 'futbol') {
    // Goles: la línea con más casas y el lado con la cuota más baja.
    const goals = bestTotal(totals, REFERENCE_GOALS_LINE)
    if (goals && isValidOdds(goals.odds)) {
      selections.push(leg('goles', 'Goles', goals.line, 'Total del partido', goals.odds, goals.prices, goals.medians))
    }

    // Tiros de Esquina (API-Sports): misma regla, línea de referencia 9.5.
    const cornerLine = bestTotal(corners, REFERENCE_CORNERS_LINE)
    if (cornerLine && isValidOdds(cornerLine.odds)) {
      selections.push(
        leg('corners', 'Tiros de Esquina', cornerLine.line, 'Total del partido', cornerLine.odds, cornerLine.prices, cornerLine.medians),
      )
    }

    // Ambos Marcan (API-Sports): el lado con la cuota mediana más baja.
    if (btts.yes.length > 0 && btts.no.length > 0) {
      const yes = roundOdds(median(btts.yes))
      const no = roundOdds(median(btts.no))
      const pickYes = yes <= no
      const odds = pickYes ? yes : no
      if (isValidOdds(odds)) {
        selections.push(
          leg('ambos', 'Ambos Marcan', pickYes ? 'Sí' : 'No', 'Ambos equipos', odds, pickYes ? btts.yes : btts.no, [
            median(btts.yes),
            median(btts.no),
          ]),
        )
      }
    }

    // Gana o Empata (API-Sports): la doble oportunidad del favorito.
    const sidesDc = [
      { team: home, prices: doubleChance.home },
      { team: away, prices: doubleChance.away },
    ]
      .filter((side) => side.prices.length > 0)
      .map((side) => ({ ...side, odds: roundOdds(median(side.prices)) }))
      .sort((left, right) => left.odds - right.odds)
    const dc = sidesDc[0]
    if (dc && isValidOdds(dc.odds)) {
      selections.push(leg('doble', 'Gana o Empata', 'Doble oportunidad', dc.team, dc.odds, dc.prices, null))
    }
  }

  // Origen de la cuota en cada pata (The Odds API o API-Sports).
  return selections.map((selection) => ({
    ...selection,
    proveedor: provider,
    note: selection.note && providerNote && !selection.note.includes('API-Sports') ? selection.note.replace(' · ', `${providerNote} · `) : selection.note,
  }))
}

function leagueToSelections(sport: Sport, payload: unknown, now: number): ParleyLeg[] {
  if (!Array.isArray(payload)) return []
  const events = payload
    .filter(isRecord)
    .sort(
      (left, right) =>
        Date.parse(String(left.commence_time)) - Date.parse(String(right.commence_time)),
    )

  const selections: ParleyLeg[] = []
  let eventCount = 0
  for (const event of events) {
    if (eventCount >= MAX_EVENTS_PER_LEAGUE) break
    const legs = eventToSelections(sport, event, now)
    if (legs.length === 0) continue
    selections.push(...legs)
    eventCount += 1
  }
  return selections
}

function buildOddsMotivo(
  realSelections: ParleyLeg[],
  failedLeagues: number,
  firstError: string | null,
): string {
  const liveSports = SPORT_ORDER.filter((sport) =>
    realSelections.some((selection) => selection.sport === sport),
  )
  const missingSports = SPORT_ORDER.filter((sport) => !liveSports.includes(sport))
  const coveredMarkets = new Set(realSelections.map((selection) => selection.market))
  const missingMarkets = SUPPORTED_MARKETS.filter((market) => !coveredMarkets.has(market))

  const parts = [
    `Cuotas en vivo de The Odds API para ${joinLabels(
      liveSports.map((sport) => SPORTS_META[sport].label),
    )}.`,
  ]
  if (missingSports.length > 0) {
    parts.push(
      `${joinLabels(missingSports.map((sport) => SPORTS_META[sport].label))}: sin cuotas reales hoy ni mañana.`,
    )
  }
  if (failedLeagues > 0) {
    parts.push(
      `${failedLeagues} ${failedLeagues === 1 ? 'liga no respondió' : 'ligas no respondieron'}${
        firstError ? ` (${firstError})` : ''
      }.`,
    )
  }
  if (missingMarkets.length > 0) {
    parts.push(`${joinLabels(missingMarkets)}: sin cuotas en la API.`)
  }
  return parts.join(' ')
}

const cacheTimeFormatter = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Bogota',
})

/** Aviso de cuotas guardadas: cuándo se guardaron y que pueden haber cambiado. */
function cachedOddsMotivo(savedAt: string | null, reason: string | null): string {
  const time = savedAt ? cacheTimeFormatter.format(new Date(savedAt)) : null
  return `${reason ?? 'La API de cuotas no está disponible'}. Se muestran cuotas reales guardadas${
    time ? ` (${time} COT)` : ''
  }: pueden haber cambiado, confírmalas en tu casa de apuestas o edítalas en el ticket.`
}

/** Marca las patas reales que vienen de la copia guardada. */
function markCached(legs: ParleyLeg[], savedAt: string): ParleyLeg[] {
  return legs.map((leg) => ({ ...leg, cuotaEnCache: true, cuotaGuardadaEn: savedAt }))
}

function withCacheInfo(snapshot: SportsDataSnapshot, savedAt: string | null): SportsDataSnapshot {
  return { ...snapshot, cuotasEnCache: true, cacheGuardadoEn: savedAt }
}

async function fetchOddsApiSnapshot(): Promise<SportsDataSnapshot> {
  let remaining: number | null = null
  // Créditos agotados o clave mal configurada: solo se piden datos guardados
  // (copia de respaldo del Worker), nunca consultas que gasten créditos.
  let cacheOnly = currentOddsBlock() !== null
  let oldestStale: string | null = null
  const track = (staleSavedAt: string | null) => {
    if (staleSavedAt && (oldestStale === null || staleSavedAt < oldestStale)) oldestStale = staleSavedAt
  }
  const blockReason = () => {
    const block = currentOddsBlock()
    return block ? oddsErrorMessage(block.code, null) : null
  }

  // El listado de deportes no consume cuota en The Odds API.
  let leagues: LeagueRequest[]
  try {
    const result = await oddsProxyGet('sports', {}, { cacheOnly })
    track(result.staleSavedAt)
    remaining = result.remaining
    // Si /sports ya informa 0 créditos, las cuotas se buscan solo en la copia guardada.
    if (currentOddsBlock()) cacheOnly = true
    leagues = await planLeagues(parseActiveSports(result.data), selectionWindow(Date.now()), cacheOnly)
  } catch (error) {
    return fallbackSnapshot(`${describeError(error)}; no hay cuotas reales.`, cacheOnly ? 0 : null)
  }

  if (leagues.length === 0) {
    return fallbackSnapshot(
      cacheOnly
        ? `${blockReason() ?? 'La API no está disponible'}; no hay cuotas guardadas de hoy ni mañana.`
        : 'La API no tiene ligas activas de Fútbol, Baloncesto o Tenis ahora.',
      cacheOnly ? 0 : remaining,
    )
  }

  const now = Date.now()
  const window = selectionWindow(now)
  let soccerIndex = 0
  const requests = leagues.map((league) => ({
    path: `sports/${league.key}/odds`,
    params: {
      regions: 'eu',
      markets:
        league.sport === 'futbol' && soccerIndex++ >= SOCCER_TOTALS_LEAGUES ? 'h2h' : ODDS_MARKETS[league.sport],
      oddsFormat: 'decimal',
      dateFormat: 'iso',
      commenceTimeFrom: oddsWindowStart(window.from),
      commenceTimeTo: apiTime(window.to),
    },
  }))
  const settle = (index: number, onlyCache: boolean): Promise<PromiseSettledResult<OddsProxyResult>> =>
    oddsProxyGet(requests[index].path, requests[index].params, { cacheOnly: onlyCache }).then(
      (value) => ({ status: 'fulfilled', value }),
      (reason: unknown) => ({ status: 'rejected', reason }),
    )
  let results: PromiseSettledResult<OddsProxyResult>[]
  if (cacheOnly) {
    // Solo caché no gasta créditos: todas las ligas a la vez.
    results = await Promise.all(requests.map((_, index) => settle(index, true)))
  } else {
    // La primera liga va sola: si la API dice que no hay créditos (o la clave
    // no sirve), las demás se piden solo a la copia guardada.
    const first = await settle(0, false)
    const quotaHit = first.status === 'rejected' && isQuotaError(first.reason)
    if (quotaHit || (first.status === 'fulfilled' && first.value.staleSavedAt)) cacheOnly = true
    const rest = await Promise.all(requests.slice(1).map((_, index) => settle(index + 1, cacheOnly)))
    results = [first, ...rest]
  }

  const realSelections: ParleyLeg[] = []
  const usedIds = new Set<string>()
  let failedLeagues = 0
  let firstError: string | null = null

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      // Competición sin datos (404/422) o sin copia guardada: se ignora sin avisar.
      if (isIgnorableLeagueError(result.reason)) return
      failedLeagues += 1
      firstError ??= describeError(result.reason)
      return
    }
    track(result.value.staleSavedAt)
    if (result.value.remaining !== null) {
      remaining =
        remaining === null ? result.value.remaining : Math.min(remaining, result.value.remaining)
    }
    const legs = leagueToSelections(leagues[index].sport, result.value.data, now)
    const marked = result.value.staleSavedAt ? markCached(legs, result.value.staleSavedAt) : legs
    for (const selection of marked) {
      if (usedIds.has(selection.id)) continue
      usedIds.add(selection.id)
      realSelections.push(selection)
    }
  })
  if (cacheOnly && currentOddsBlock()?.code === 'OUT_OF_USAGE_CREDITS') remaining = 0

  if (realSelections.length === 0) {
    return fallbackSnapshot(
      cacheOnly
        ? `${blockReason() ?? firstError ?? 'La API no está disponible'}; no hay cuotas guardadas de hoy ni mañana.`
        : failedLeagues === leagues.length && firstError
          ? `${firstError}; no hay cuotas reales.`
          : 'La API no tiene cuotas para hoy ni mañana.',
      remaining,
    )
  }

  const { selections } = mergeWithFallback(realSelections)
  const anyCached = realSelections.some((selection) => selection.cuotaEnCache)
  const snapshot = buildSnapshot(
    selections,
    realSelections.length,
    anyCached
      ? cachedOddsMotivo(oldestStale, blockReason() ?? firstError)
      : buildOddsMotivo(realSelections, failedLeagues, firstError),
    remaining,
  )
  return anyCached ? withCacheInfo(snapshot, oldestStale) : snapshot
}

/* -------------------------------------------------------------------------- */
/*                  API-Sports (respaldo) y orden de proveedores              */
/* -------------------------------------------------------------------------- */

/** API-Sports cubre Fútbol (API-Football) y Baloncesto (API-Basketball). */
const APISPORTS_SPORTS: Sport[] = ['futbol', 'baloncesto']
/** Partidos por deporte y día que se convierten en selecciones. */
const MAX_APISPORTS_EVENTS = 30

function settleResult(promise: Promise<OddsProxyResult>): Promise<PromiseSettledResult<OddsProxyResult>> {
  return promise.then(
    (value) => ({ status: 'fulfilled', value }),
    (reason: unknown) => ({ status: 'rejected', reason }),
  )
}

/**
 * Cuotas de API-Sports de hoy y mañana (America/Bogota), ya normalizadas por
 * el Worker al formato de The Odds API. El Worker cachea cada día y deporte
 * para cuidar el cupo diario y sirve la copia guardada si se agota.
 */
async function fetchApiSportsSnapshot(): Promise<SportsDataSnapshot> {
  const now = Date.now()
  const today = bogotaDateKey(now)
  const jobs = APISPORTS_SPORTS.flatMap((sport) => [today, addDays(today, 1)].map((date) => ({ sport, date })))
  // De a uno (fútbol hoy, fútbol mañana, baloncesto…): sin ráfagas que
  // superen el límite por minuto del plan de API-Sports.
  const results: PromiseSettledResult<OddsProxyResult>[] = []
  for (const job of jobs) {
    results.push(await settleResult(oddsProxyGet('apisports/board', { sport: job.sport, date: job.date })))
  }

  const legs: ParleyLeg[] = []
  const usedIds = new Set<string>()
  let firstError: string | null = null
  let missingKey = false
  const answered = new Set<Sport>()
  let oldestStale: string | null = null
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const reason = result.reason
      if (reason instanceof OddsProxyError && reason.code === 'APISPORTS_MISSING_KEY') missingKey = true
      const http = reason instanceof OddsProxyError && reason.status ? `HTTP ${reason.status} · ` : ''
      firstError ??= `${http}${describeError(reason)}`
      return
    }
    answered.add(jobs[index].sport)
    const { data, staleSavedAt } = result.value
    if (staleSavedAt && (oldestStale === null || staleSavedAt < oldestStale)) oldestStale = staleSavedAt
    if (!Array.isArray(data)) return
    const events = data
      .filter(isRecord)
      .sort((left, right) => Date.parse(String(left.commence_time)) - Date.parse(String(right.commence_time)))
    let count = 0
    for (const event of events) {
      if (count >= MAX_APISPORTS_EVENTS) break
      const eventLegs = eventToSelections(jobs[index].sport, event, now)
      if (eventLegs.length === 0) continue
      count += 1
      for (const selection of staleSavedAt ? markCached(eventLegs, staleSavedAt) : eventLegs) {
        if (usedIds.has(selection.id)) continue
        usedIds.add(selection.id)
        legs.push(selection)
      }
    }
  })

  if (legs.length === 0) {
    return fallbackSnapshot(apiSportsEmptyReason(missingKey, firstError, [...answered]))
  }
  const sports = SPORT_ORDER.filter((sport) => legs.some((selection) => selection.sport === sport))
  const { selections } = mergeWithFallback(legs)
  const anyCached = legs.some((selection) => selection.cuotaEnCache)
  const snapshot = buildSnapshot(
    selections,
    legs.length,
    anyCached
      ? cachedOddsMotivo(oldestStale, firstError ? `API-Sports: ${firstError}` : 'API-Sports sin cupo por ahora')
      : `Cuotas de API-Sports para ${joinLabels(sports.map((sport) => SPORTS_META[sport].label))}.`,
  )
  return anyCached ? withCacheInfo(snapshot, oldestStale) : snapshot
}

/**
 * Diagnóstico claro (sin secretos) cuando API-Sports no deja cuotas: clave no
 * detectada, error HTTP/de la API con su texto, o respuesta correcta pero sin
 * cuotas para hoy ni mañana (hora de Colombia). Tenis no lo ofrece API-Sports.
 */
function apiSportsEmptyReason(missingKey: boolean, error: string | null, answered: Sport[]): string {
  if (missingKey) return 'API-Sports: el Worker no detecta la clave APISPORTS_KEY; no hay cuotas reales.'
  const empty = answered.length > 0
    ? `respondió sin cuotas para hoy ni mañana (hora de Colombia) en ${joinLabels(answered.map((sport) => SPORTS_META[sport].label))}`
    : ''
  if (error) {
    return `API-Sports: error ${error}${empty ? `; además ${empty}` : ''}; no hay cuotas reales.`
  }
  return `API-Sports ${empty || 'no tiene cuotas para hoy ni mañana'} (Tenis no lo ofrece API-Sports); no hay cuotas reales.`
}

/** Motivo corto de un intento fallido, sin la cola "no hay cuotas reales". */
function shortReason(snapshot: SportsDataSnapshot): string {
  return (snapshot.motivo ?? 'sin cuotas')
    .replace(/;?\s*no hay cuotas (reales|guardadas de hoy ni mañana)\.?$/i, '')
    .replace(/\.$/, '')
}

/**
 * Une el resultado elegido con las patas reales de otros intentos para los
 * deportes que el elegido no cubre (p. ej. Tenis desde la copia de The Odds
 * API cuando el respaldo es API-Sports, que no tiene tenis).
 */
function combineSnapshots(primary: SportsDataSnapshot, others: SportsDataSnapshot[], motivo: string): SportsDataSnapshot {
  const primaryReal = primary.selections.filter((selection) => selection.esDatoReal)
  const covered = new Set(primaryReal.map((selection) => selection.sport))
  const ids = new Set(primaryReal.map((selection) => selection.id))
  const extra = others
    .flatMap((snapshot) => snapshot.selections.filter((selection) => selection.esDatoReal))
    .filter((selection) => !covered.has(selection.sport) && !ids.has(selection.id))
  const real = [...primaryReal, ...extra]
  const { selections } = mergeWithFallback(real)
  const cached = real.filter((selection) => selection.cuotaEnCache)
  const snapshot = buildSnapshot(selections, real.length, motivo, primary.peticionesRestantes)
  if (cached.length === 0) return snapshot
  const oldest = cached.map((selection) => selection.cuotaGuardadaEn ?? '').filter(Boolean).sort()[0] ?? null
  return withCacheInfo(snapshot, oldest)
}

/**
 * Cuotas según el orden de proveedores del Worker (ODDS_PROVIDER_ORDER):
 * por defecto The Odds API y, si se queda sin créditos o falla (401/402/429),
 * API-Sports como respaldo automático. Se prefiere siempre una cuota vigente
 * a una guardada; si ninguna está vigente, la mejor copia guardada.
 */
async function fetchProxySnapshot(): Promise<SportsDataSnapshot> {
  const { order, apiSports } = await oddsProviders()
  const providers = order.filter((provider) => provider !== 'apisports' || apiSports)
  const attempts: { provider: OddsProvider; snapshot: SportsDataSnapshot }[] = []

  for (const provider of providers) {
    const snapshot = provider === 'apisports' ? await fetchApiSportsSnapshot() : await fetchOddsApiSnapshot()
    attempts.push({ provider, snapshot })
    if (snapshot.realCount > 0 && !snapshot.cuotasEnCache) {
      const previous = attempts.slice(0, -1)
      if (previous.length === 0) return snapshot
      const reasons = previous.map(({ provider: failed, snapshot: result }) =>
        `${failed === 'apisports' ? 'API-Sports' : 'The Odds API'}: ${shortReason(result)}`,
      )
      return combineSnapshots(
        snapshot,
        previous.map((item) => item.snapshot),
        `${reasons.join('. ')}. Respaldo activo · ${snapshot.motivo ?? 'cuotas reales'}`,
      )
    }
  }

  // Ninguno vigente: la copia guardada con más selecciones, completada con las demás.
  const withData = attempts.filter(({ snapshot }) => snapshot.realCount > 0).sort((a, b) => b.snapshot.realCount - a.snapshot.realCount)
  const best = withData[0]
  if (best) {
    return combineSnapshots(
      best.snapshot,
      withData.slice(1).map((item) => item.snapshot),
      best.snapshot.motivo ?? cachedOddsMotivo(best.snapshot.cacheGuardadoEn ?? null, null),
    )
  }
  const last = attempts.at(-1)?.snapshot ?? fallbackSnapshot('No hay proveedores de cuotas disponibles.')
  const motivo = attempts.map(({ provider, snapshot }) => `${provider === 'apisports' ? 'API-Sports' : 'The Odds API'}: ${shortReason(snapshot)}`).join('. ')
  return { ...last, motivo: `${motivo}. No hay cuotas reales.` }
}

/* -------------------------------------------------------------------------- */
/*                 Adaptador genérico (JSON propio con estadísticas)          */
/* -------------------------------------------------------------------------- */

const SPORT_ALIASES: Record<string, Sport> = {
  futbol: 'futbol',
  soccer: 'futbol',
  football: 'futbol',
  baloncesto: 'baloncesto',
  basketball: 'baloncesto',
  nba: 'baloncesto',
  tenis: 'tenis',
  tennis: 'tenis',
}

const MARKET_ALIASES: Record<string, Market> = {
  ...Object.fromEntries(
    SUPPORTED_MARKETS.map((market) => [normalizeText(market), market]),
  ),
  'ambos anotan': 'Ambos Marcan',
  btts: 'Ambos Marcan',
  corners: 'Tiros de Esquina',
  tarjetas: 'Amarillas',
  'tiros al arco': 'Tiro al Arco de Jugador',
  atajadas: 'Atajadas del Arquero',
  'atajadas del portero': 'Atajadas del Arquero',
  'goalkeeper saves': 'Atajadas del Arquero',
  saves: 'Atajadas del Arquero',
}

function parseSport(value: unknown): Sport | null {
  const text = asText(value)
  if (!text) return null
  return SPORT_ALIASES[normalizeText(text)] ?? null
}

function parseMarket(value: unknown): Market | null {
  const text = asText(value)
  if (!text) return null
  return MARKET_ALIASES[normalizeText(text)] ?? null
}

function parseResearch(value: unknown): LegResearch | null {
  if (!isRecord(value)) return null

  const source = isRecord(value.investigacion)
    ? value.investigacion
    : isRecord(value.stats)
      ? value.stats
      : null
  if (!source) return null

  let racha: string[] = []
  if (Array.isArray(source.racha)) {
    racha = source.racha
      .map((item) => (typeof item === 'string' ? item.trim().toUpperCase() : ''))
      .filter((item): item is FormResult => ['V', 'E', 'D'].includes(item))
  } else if (typeof source.racha === 'string') {
    racha = source.racha
      .toUpperCase()
      .replace(/[^VED]/g, '')
      .split('')
  }

  // La ficha debe tener los últimos 5 resultados y no se completan huecos.
  racha = racha.slice(-5)
  if (racha.length !== 5) return null

  const promedioRaw = isRecord(source.promedioClave)
    ? source.promedioClave
    : isRecord(source.promedio)
      ? source.promedio
      : null
  if (!promedioRaw) return null

  const etiqueta = asText(promedioRaw.etiqueta)
  const valor =
    typeof promedioRaw.valor === 'number'
      ? String(promedioRaw.valor)
      : asText(promedioRaw.valor)
  const contexto = asText(source.contexto)
  const conclusion = asText(source.conclusion)

  if (!etiqueta || !valor || !contexto || !conclusion) return null

  return {
    racha: racha as FormResult[],
    promedioClave: { etiqueta, valor },
    contexto,
    conclusion,
  }
}

function slugId(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function parseSelection(raw: unknown, usedIds: Set<string>): ParleyLeg | null {
  if (!isRecord(raw)) return null

  const sport = parseSport(raw.sport ?? raw.deporte)
  const market = parseMarket(raw.market ?? raw.mercado)
  const event = asText(raw.event ?? raw.partido)
  const competition = asText(raw.competition ?? raw.competicion)
  const selection = asText(raw.selection ?? raw.seleccion)
  if (!sport || !market || !event || !competition || !selection) return null

  const oddsRaw =
    typeof raw.odds === 'number' ? raw.odds : Number.parseFloat(String(raw.odds))
  if (!isValidOdds(oddsRaw)) return null

  // Este formato promete estadísticas: si faltan, la selección se descarta.
  const investigacion = parseResearch(raw)
  if (!investigacion) return null

  const startText = asText(raw.inicio ?? raw.commence_time ?? raw.startTime)
  const startMs = startText ? Date.parse(startText) : Number.NaN
  const homeCrest = asHttpUrl(raw.escudoLocal ?? raw.homeLogo)
  const awayCrest = asHttpUrl(raw.escudoVisitante ?? raw.awayLogo)
  const line = asText(raw.line ?? raw.linea) ?? 'ML'
  const note = asText(raw.note ?? raw.nota) ?? undefined
  const baseId =
    asText(raw.id) ??
    `api-${slugId(event)}-${slugId(market)}-${slugId(selection)}`
  const baseSlug = slugId(baseId) || 'seleccion'
  let id = baseSlug
  let suffix = 2
  while (usedIds.has(id)) {
    id = `${baseSlug}-${suffix}`
    suffix += 1
  }
  usedIds.add(id)

  return {
    id,
    sport,
    competition,
    event,
    market,
    line,
    selection,
    odds: roundOdds(oddsRaw),
    note,
    investigacion,
    ...(Number.isFinite(startMs) ? { inicio: new Date(startMs).toISOString() } : {}),
    ...(homeCrest || awayCrest
      ? { escudos: { local: homeCrest ?? undefined, visitante: awayCrest ?? undefined } }
      : {}),
    esDatoReal: true,
    fuenteDato: REAL_SOURCE,
  }
}

function extractRawSelections(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  if (!isRecord(payload)) return []

  for (const key of ['selections', 'data', 'items']) {
    const value = payload[key]
    if (Array.isArray(value)) return value
    if (isRecord(value) && Array.isArray(value.selections)) return value.selections
  }

  return []
}

async function fetchGenericSnapshot(config: ApiConfig): Promise<SportsDataSnapshot> {
  let url: URL
  try {
    url = new URL(config.apiUrl)
  } catch {
    return fallbackSnapshot('La URL de la API no es válida; no hay cuotas reales.')
  }

  url.searchParams.set('sports', SPORT_ORDER.join(','))
  url.searchParams.set('markets', SUPPORTED_MARKETS.join(','))
  url.searchParams.set('includeStats', 'true')

  let payload: unknown
  try {
    payload = (
      // Sin clave en el navegador: una API propia debe ser pública o ir
      // detrás de su propio intermediario.
      await requestJson(url)
    ).data
  } catch (error) {
    return fallbackSnapshot(`${describeError(error)}; no hay cuotas reales.`)
  }

  const rawSelections = extractRawSelections(payload)
  const usedIds = new Set<string>()
  const realSelections = rawSelections
    .map((raw) => parseSelection(raw, usedIds))
    .filter((selection): selection is ParleyLeg => selection !== null)

  if (realSelections.length === 0) {
    return fallbackSnapshot(
      'La API no devolvió estadísticas completas; no hay cuotas reales.',
    )
  }

  const { selections } = mergeWithFallback(realSelections)
  const rejected = rawSelections.length - realSelections.length
  const motivo =
    rejected > 0 ? `Se ignoraron ${rejected} registros de la API sin estadísticas completas.` : null

  return buildSnapshot(selections, realSelections.length, motivo)
}

/* -------------------------------------------------------------------------- */
/*                          Caché en sessionStorage                           */
/* -------------------------------------------------------------------------- */

function readSessionCache(source: string): CachedEntry | null {
  try {
    const raw = window.sessionStorage.getItem(CACHE_STORAGE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.version !== 4 || parsed.source !== source) return null
    const savedAt = asNumber(parsed.savedAt)
    if (savedAt === null || Date.now() - savedAt > CACHE_TTL_MS) return null
    const snapshot = parsed.snapshot
    if (!isRecord(snapshot) || !Array.isArray(snapshot.selections)) return null
    return parsed as unknown as CachedEntry
  } catch {
    return null
  }
}

function writeSessionCache(source: string, snapshot: SportsDataSnapshot): void {
  try {
    const entry: CachedEntry = { version: 4, source, savedAt: Date.now(), snapshot }
    window.sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(entry))
  } catch {
    // sessionStorage puede estar lleno o bloqueado: se sigue sin caché.
  }
}

/* -------------------------------------------------------------------------- */
/*            Última jornada con cuotas reales (localStorage, 36 h)           */
/* -------------------------------------------------------------------------- */

interface LastGoodEntry {
  version: 1
  savedAt: string
  selections: ParleyLeg[]
}

/** Guarda solo las cuotas reales recién consultadas (no la copia de respaldo). */
function writeLastGood(snapshot: SportsDataSnapshot): void {
  if (snapshot.cuotasEnCache) return
  const real = snapshot.selections.filter((selection) => selection.esDatoReal && selection.inicio)
  if (real.length === 0) return
  try {
    const entry: LastGoodEntry = { version: 1, savedAt: snapshot.fetchedAt, selections: real }
    window.localStorage.setItem(LAST_GOOD_STORAGE_KEY, JSON.stringify(entry))
  } catch {
    // Sin espacio o sin localStorage: se sigue sin esta copia.
  }
}

/**
 * Si la API (y el Worker) no dan cuotas, recupera las últimas reales de este
 * dispositivo: solo partidos por jugar de hoy o mañana (hora de Colombia),
 * marcados como cuota guardada. Nunca se inventan cuotas.
 */
function lastGoodSnapshot(failed: SportsDataSnapshot, now = Date.now()): SportsDataSnapshot | null {
  try {
    const raw = window.localStorage.getItem(LAST_GOOD_STORAGE_KEY)
    if (!raw) return null
    const entry = JSON.parse(raw) as Partial<LastGoodEntry>
    if (entry.version !== 1 || typeof entry.savedAt !== 'string' || !Array.isArray(entry.selections)) return null
    const savedAt = Date.parse(entry.savedAt)
    if (!Number.isFinite(savedAt) || now - savedAt > LAST_GOOD_MAX_AGE_MS) return null
    const window_ = selectionWindow(now)
    const legs = entry.selections.filter((selection) => {
      const start = Date.parse(selection.inicio ?? '')
      return selection.esDatoReal && Number.isFinite(start) && start >= window_.from && start < window_.to
    })
    if (legs.length === 0) return null
    const cached = legs.map((leg) => ({
      ...leg,
      cuotaEnCache: true,
      cuotaGuardadaEn: leg.cuotaGuardadaEn ?? entry.savedAt,
    })) as ParleyLeg[]
    const reason = (failed.motivo ?? '').replace(/;?\s*no hay cuotas (reales|guardadas de hoy ni mañana)\.?$/i, '')
    const { selections } = mergeWithFallback(cached)
    return withCacheInfo(
      buildSnapshot(selections, cached.length, cachedOddsMotivo(entry.savedAt, reason || null), failed.peticionesRestantes),
      entry.savedAt,
    )
  } catch {
    return null
  }
}

/* -------------------------------------------------------------------------- */
/*                                API pública                                 */
/* -------------------------------------------------------------------------- */

let memoryCache: { snapshot: SportsDataSnapshot; expiresAt: number } | null = null
let pendingSnapshot: Promise<SportsDataSnapshot> | null = null

/**
 * Carga selecciones reales si hay configuración válida.
 * - Sin `force`, reutiliza la caché de memoria o de sessionStorage (30 min).
 * - Ante cualquier fallo devuelve datos locales con esDatoReal: false.
 */
export function loadSportsData(
  options: { force?: boolean } = {},
): Promise<SportsDataSnapshot> {
  if (pendingSnapshot) return pendingSnapshot
  if (!options.force && memoryCache && memoryCache.expiresAt > Date.now()) {
    return Promise.resolve(memoryCache.snapshot)
  }

  const config = readConfig()
  if (config.mode === 'off') {
    const snapshot = fallbackSnapshot('Cuotas de The Odds API desactivadas (VITE_ODDS_PROXY_URL=off).')
    memoryCache = { snapshot, expiresAt: Number.POSITIVE_INFINITY }
    return Promise.resolve(snapshot)
  }

  const source = cacheSource(config)
  if (!options.force) {
    const cached = readSessionCache(source)
    if (cached) {
      const snapshot: SportsDataSnapshot = { ...cached.snapshot, desdeCache: true }
      memoryCache = { snapshot, expiresAt: cached.savedAt + CACHE_TTL_MS }
      return Promise.resolve(snapshot)
    }
  }

  // "Actualizar" vuelve a intentar aunque hubiera un bloqueo por cuota: el
  // Worker sigue protegiendo los créditos con su propio bloqueo.
  if (options.force) clearOddsBlock()
  const request = config.mode === 'odds-proxy' ? fetchProxySnapshot() : fetchGenericSnapshot(config)

  pendingSnapshot = request
    .catch(() =>
      fallbackSnapshot('No fue posible procesar la respuesta; no hay cuotas reales.'),
    )
    .then((result) => {
      // Sin cuotas: la última jornada real guardada en este dispositivo, si sirve.
      const snapshot = result.realCount > 0 ? result : (lastGoodSnapshot(result) ?? result)
      const live = snapshot.realCount > 0 && !snapshot.cuotasEnCache
      memoryCache = {
        snapshot,
        expiresAt:
          Date.now() + (live ? CACHE_TTL_MS : snapshot.cuotasEnCache ? CACHED_ODDS_RETRY_MS : FALLBACK_RETRY_MS),
      }
      // Solo se guardan las respuestas con cuotas reales recién consultadas.
      if (live) {
        writeSessionCache(source, snapshot)
        writeLastGood(snapshot)
      }
      return snapshot
    })
    .finally(() => {
      pendingSnapshot = null
    })

  return pendingSnapshot
}

/** Permite forzar una recarga en pruebas o tras cambiar las variables de entorno. */
export function clearSportsDataCache(): void {
  memoryCache = null
  try {
    window.sessionStorage.removeItem(CACHE_STORAGE_KEY)
  } catch {
    // Sin acceso a sessionStorage no hay nada que limpiar.
  }
}
