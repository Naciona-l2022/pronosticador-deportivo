/**
 * Acceso a The Odds API a través del Worker de GanaPlay (/api/odds/*).
 *
 * El navegador nunca recibe ni envía la clave: la agrega el Worker (secreto
 * ODDS_API_KEY). Este módulo es la única puerta de entrada a las cuotas y la
 * comparten "Armar parley", el generador y el centro de partidos.
 *
 * Si The Odds API responde OUT_OF_USAGE_CREDITS o INVALID_KEY (o falta la
 * clave en el Worker), se bloquean las consultas con costo (/odds, /scores)
 * en todas las pestañas durante un tiempo, en vez de seguir intentando.
 *
 * Mientras dura el bloqueo, la app puede pedir en modo "solo caché": el Worker
 * responde con la copia de respaldo compartida (últimos partidos/cuotas
 * guardados) y nunca consulta a la API, así que no gasta créditos.
 */

/** Base del intermediario. 'off' desactiva las cuotas de The Odds API. */
const PROXY_BASE = (import.meta.env.VITE_ODDS_PROXY_URL ?? '/api/odds').trim().replace(/\/+$/, '')

const BLOCK_STORAGE_KEY = 'ganaplay:odds-block'
const OUT_OF_CREDITS_BLOCK_MS = 30 * 60 * 1000
const CONFIG_BLOCK_MS = 10 * 60 * 1000
const REQUEST_TIMEOUT_MS = 12_000
/**
 * Tras un HTTP 429 (límite por minuto) de un proveedor, sus consultas pasan
 * a "solo caché" durante este tiempo: el Worker responde con la copia
 * guardada y no consulta a la API, así no se encadenan más 429.
 */
export const RATE_LIMIT_COOLDOWN_MS = 60 * 1000

export type OddsBlockCode = 'OUT_OF_USAGE_CREDITS' | 'INVALID_KEY' | 'MISSING_KEY'

export interface OddsBlock {
  code: OddsBlockCode
  until: number
}

/** Error del intermediario con el código HTTP y el error_code de la API. */
export class OddsProxyError extends Error {
  readonly status: number | null
  readonly code: string | null

  constructor(message: string, status: number | null, code: string | null) {
    super(message)
    this.status = status
    this.code = code
  }
}

let lastRemaining: number | null = null
let memoryBlock: OddsBlock | null = null

export type RateLimitedProvider = 'theoddsapi' | 'apisports'
const rateLimitedUntil: Record<RateLimitedProvider, number> = { theoddsapi: 0, apisports: 0 }

/** Proveedor en pausa por un 429 reciente (hasta cuándo), o null. */
export function rateLimitCooldown(provider: RateLimitedProvider, now = Date.now()): number | null {
  return rateLimitedUntil[provider] > now ? rateLimitedUntil[provider] : null
}

function setRateLimited(provider: RateLimitedProvider, now = Date.now()): void {
  rateLimitedUntil[provider] = now + RATE_LIMIT_COOLDOWN_MS
}

/** Solo para pruebas y para "Actualizar": quita las pausas por 429. */
export function clearRateLimitCooldowns(): void {
  rateLimitedUntil.theoddsapi = 0
  rateLimitedUntil.apisports = 0
}

function isRateLimitError(status: number | null, code: string | null): boolean {
  return status === 429 || code === 'RATE_LIMITED' || code === 'APISPORTS_RATE_LIMITED'
}

/** Rutas que no consultan a la API (estado, configuración, diagnóstico). */
function isMetaPath(path: string): boolean {
  return /^(status|providers|config)\b|^apisports\/(diagnose|status)\b/.test(path.replace(/^\/+/, ''))
}

export function oddsProxyEnabled(): boolean {
  return PROXY_BASE !== '' && PROXY_BASE.toLowerCase() !== 'off'
}

/** Créditos restantes informados por la última respuesta (o null). */
export function lastOddsRemaining(): number | null {
  return lastRemaining
}

/** Bloqueo vigente por créditos agotados o clave inválida/ausente. */
export function currentOddsBlock(now = Date.now()): OddsBlock | null {
  if (memoryBlock && memoryBlock.until > now) return memoryBlock
  memoryBlock = null
  try {
    const raw = window.localStorage.getItem(BLOCK_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<OddsBlock>
    if (
      (parsed.code === 'OUT_OF_USAGE_CREDITS' || parsed.code === 'INVALID_KEY' || parsed.code === 'MISSING_KEY') &&
      typeof parsed.until === 'number' &&
      parsed.until > now
    ) {
      memoryBlock = { code: parsed.code, until: parsed.until }
      return memoryBlock
    }
    window.localStorage.removeItem(BLOCK_STORAGE_KEY)
  } catch {
    // Sin localStorage: queda solo el bloqueo en memoria.
  }
  return null
}

function setBlock(code: OddsBlockCode, now = Date.now()): void {
  memoryBlock = { code, until: now + (code === 'OUT_OF_USAGE_CREDITS' ? OUT_OF_CREDITS_BLOCK_MS : CONFIG_BLOCK_MS) }
  if (code === 'OUT_OF_USAGE_CREDITS') lastRemaining = 0
  try {
    window.localStorage.setItem(BLOCK_STORAGE_KEY, JSON.stringify(memoryBlock))
  } catch {
    // Sin persistencia: el bloqueo vale para esta pestaña.
  }
}

/** Quita el bloqueo (p. ej. tras recargar créditos y pulsar "Actualizar"). */
export function clearOddsBlock(): void {
  memoryBlock = null
  try {
    window.localStorage.removeItem(BLOCK_STORAGE_KEY)
  } catch {
    // Nada que limpiar.
  }
}

/** Rutas de API-Sports (respaldo): sus bloqueos los maneja el Worker aparte. */
export function isApiSportsPath(path: string): boolean {
  return path.replace(/^\/+/, '').startsWith('apisports/')
}

/** /odds y /scores descuentan créditos; /sports y /events no. */
export function isCostlyOddsPath(path: string): boolean {
  return /\/(odds|scores)$/.test(path)
}

export function oddsErrorMessage(code: string | null, status: number | null): string {
  switch (code) {
    case 'OUT_OF_USAGE_CREDITS':
      return 'Créditos de The Odds API agotados: se pausan las consultas de cuotas hasta recargar o renovar el plan'
    case 'INVALID_KEY':
      return 'La clave de The Odds API configurada en el servidor no es válida'
    case 'MISSING_KEY':
      return 'Falta configurar ODDS_API_KEY en el Worker de Cloudflare'
    case 'PROXY_UNAVAILABLE':
      return 'El intermediario de cuotas (/api/odds) no está disponible'
    case 'RATE_LIMITED':
      return 'La API limitó las peticiones (429): reintenta en unos segundos'
    case 'NO_CACHED_DATA':
      return 'No hay cuotas guardadas de esta consulta'
    case 'APISPORTS_LIMIT':
      return 'Cupo diario de API-Sports agotado'
    case 'APISPORTS_PLAN':
      return 'El plan de API-Sports no incluye esta consulta'
    case 'APISPORTS_INVALID_KEY':
      return 'La clave de API-Sports configurada en el servidor no es válida'
    case 'APISPORTS_MISSING_KEY':
      return 'API-Sports no está configurado (falta APISPORTS_KEY en el Worker)'
    case 'APISPORTS_RATE_LIMITED':
      return 'API-Sports limitó las peticiones (429)'
    case 'APISPORTS_UNAVAILABLE':
      return 'API-Sports no respondió'
    default:
      break
  }
  if (status === 429) return 'La API limitó las peticiones (429): reintenta en unos segundos'
  if (status === 422) return 'La API no aceptó la consulta (422)'
  if (status === 404) return 'La API no tiene esa competición (404)'
  return status ? `La API respondió ${status}` : 'No fue posible conectar con la API de cuotas'
}

function parseErrorMessage(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { message?: unknown }
    return typeof parsed.message === 'string' ? parsed.message.slice(0, 160) : null
  } catch {
    return null
  }
}

function parseErrorCode(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { error_code?: unknown }
    return typeof parsed.error_code === 'string' ? parsed.error_code : null
  } catch {
    return null
  }
}

export interface OddsProxyResult {
  data: unknown
  remaining: number | null
  /**
   * Si la respuesta es la copia de respaldo del Worker (la API no pudo
   * responder o se pidió solo caché): cuándo se guardó. null = datos vigentes.
   */
  staleSavedAt: string | null
}

/**
 * GET a The Odds API vía el Worker. `path` sin barra inicial, p. ej.
 * 'sports/soccer_epl/odds'. Lanza OddsProxyError ante cualquier fallo.
 * Con `cacheOnly`, el Worker responde solo con datos guardados (sin gastar).
 */
export async function oddsProxyGet(
  path: string,
  params: Record<string, string> = {},
  options: { cacheOnly?: boolean } = {},
): Promise<OddsProxyResult> {
  if (!oddsProxyEnabled()) throw new OddsProxyError(oddsErrorMessage('PROXY_UNAVAILABLE', null), null, 'PROXY_UNAVAILABLE')

  // Con créditos agotados no se consulta nada que cueste; con la clave mal
  // configurada, nada en absoluto. "Solo caché" no gasta: siempre se permite.
  // Los bloqueos de The Odds API no frenan a API-Sports (otro proveedor).
  const block = isApiSportsPath(path) || path === 'status' ? null : currentOddsBlock()
  const provider: RateLimitedProvider = isApiSportsPath(path) ? 'apisports' : 'theoddsapi'
  // Pausa por 429: solo la copia guardada del Worker (no consulta a la API).
  const coolingDown = !isMetaPath(path) && rateLimitCooldown(provider) !== null
  // Sin créditos, /sports y /events siguen siendo gratis: se piden normal.
  const cacheOnly =
    coolingDown ||
    (Boolean(options.cacheOnly) && (isCostlyOddsPath(path) || (block !== null && block.code !== 'OUT_OF_USAGE_CREDITS')))
  if (!cacheOnly && block && (block.code !== 'OUT_OF_USAGE_CREDITS' || isCostlyOddsPath(path))) {
    throw new OddsProxyError(oddsErrorMessage(block.code, null), null, block.code)
  }

  const query = new URLSearchParams(params)
  const search = query.toString()
  const url = `${PROXY_BASE}/${path.replace(/^\/+/, '')}${search ? `?${search}` : ''}`
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let response: Response
  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (cacheOnly) headers['x-ganaplay-mode'] = 'cache-only'
    response = await fetch(url, { headers, signal: controller.signal })
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError'
    throw new OddsProxyError(aborted ? 'La API no respondió a tiempo' : oddsErrorMessage(null, null), null, null)
  } finally {
    window.clearTimeout(timeout)
  }

  const remainingHeader = Number.parseFloat(response.headers.get('x-requests-remaining') ?? '')
  const remaining = Number.isFinite(remainingHeader) ? remainingHeader : null
  if (remaining !== null) lastRemaining = remaining

  const body = await response.text()
  // Sin el Worker (p. ej. `vite` sin `wrangler dev`) llega el HTML de la app.
  const isJson = (response.headers.get('content-type') ?? '').includes('json')

  if (!response.ok) {
    const code = isJson ? parseErrorCode(body) : null
    if (!isMetaPath(path) && isRateLimitError(response.status, code)) setRateLimited(provider)
    if (!isApiSportsPath(path) && (code === 'OUT_OF_USAGE_CREDITS' || code === 'INVALID_KEY' || code === 'MISSING_KEY')) {
      setBlock(code)
    }
    // API-Sports: se agrega el texto exacto que devolvió (diagnóstico, nunca trae la clave).
    const detail = isApiSportsPath(path) && isJson ? parseErrorMessage(body) : null
    const base = oddsErrorMessage(code, response.status)
    // Sin repetir el mismo texto (p. ej. "…(429)" y "…(429).").
    const same = detail !== null && detail.replace(/[.\s]+$/, '') === base.replace(/[.\s]+$/, '')
    throw new OddsProxyError(detail && !same ? `${base} (${detail})` : base, response.status, code)
  }
  if (!isJson) {
    throw new OddsProxyError(oddsErrorMessage('PROXY_UNAVAILABLE', null), response.status, 'PROXY_UNAVAILABLE')
  }

  let data: unknown
  try {
    data = JSON.parse(body) as unknown
  } catch {
    throw new OddsProxyError('La API no devolvió un JSON válido', response.status, null)
  }
  const stale = response.headers.get('x-ganaplay-cache') === 'STALE'
  const savedAt = stale ? response.headers.get('x-ganaplay-saved-at') : null
  if (stale) {
    // La copia llegó porque la API no pudo responder: se recuerda el motivo.
    const reason = response.headers.get('x-ganaplay-error')
    if (!isApiSportsPath(path) && (reason === 'OUT_OF_USAGE_CREDITS' || reason === 'INVALID_KEY' || reason === 'MISSING_KEY')) setBlock(reason)
    if (!isMetaPath(path) && isRateLimitError(null, reason)) setRateLimited(provider)
  }
  // Se gastó el último crédito: las siguientes consultas con costo se pausan.
  if (remaining !== null && remaining <= 0) setBlock('OUT_OF_USAGE_CREDITS')
  return { data, remaining, staleSavedAt: stale ? (savedAt ?? new Date().toISOString()) : null }
}

export type OddsProvider = 'theoddsapi' | 'apisports'

const DEFAULT_ORDER: OddsProvider[] = ['theoddsapi', 'apisports']
let providerOrderCache: { order: OddsProvider[]; apiSports: boolean; at: number } | null = null

/**
 * Orden de proveedores configurado en el Worker (ODDS_PROVIDER_ORDER) y si
 * API-Sports tiene clave. /status no consulta ninguna API: no gasta cupo.
 */
export async function oddsProviders(): Promise<{ order: OddsProvider[]; apiSports: boolean }> {
  if (providerOrderCache && Date.now() - providerOrderCache.at < 10 * 60 * 1000) return providerOrderCache
  let order = DEFAULT_ORDER
  let apiSports = true
  try {
    const { data } = await oddsProxyGet('status')
    const providers = (data as { providers?: { order?: unknown; apisports?: { configured?: unknown } } }).providers
    if (Array.isArray(providers?.order)) {
      const parsed = providers.order.filter((item): item is OddsProvider => item === 'theoddsapi' || item === 'apisports')
      if (parsed.length > 0) order = parsed
    }
    if (typeof providers?.apisports?.configured === 'boolean') apiSports = providers.apisports.configured
  } catch {
    // Sin /status (Worker antiguo o caído): orden por defecto.
  }
  providerOrderCache = { order, apiSports, at: Date.now() }
  return providerOrderCache
}

/** ISO sin milisegundos y redondeado hacia abajo a 15 min (clave de caché estable). */
export function oddsWindowStart(time: number): string {
  const slot = 15 * 60 * 1000
  return new Date(Math.floor(time / slot) * slot).toISOString().replace(/\.\d{3}Z$/, 'Z')
}
