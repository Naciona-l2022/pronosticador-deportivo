/**
 * Worker de GanaPlay: sirve la app (assets de ./dist) y hace de intermediario
 * para The Odds API en /api/odds/*.
 *
 * - La clave vive solo en el servidor (secreto ODDS_API_KEY); el navegador
 *   nunca la ve.
 * - Caché compartida para todos los usuarios (memoria del isolate + Cache API
 *   + KV opcional ODDS_CACHE): una misma consulta gasta créditos una sola vez
 *   por intervalo, no una vez por visitante.
 * - Solo se permiten las rutas y parámetros que usa la app (nadie puede usar
 *   este Worker para gastar créditos con consultas arbitrarias).
 * - Detecta OUT_OF_USAGE_CREDITS e INVALID_KEY: con créditos agotados deja de
 *   consultar /odds y /scores (cuestan créditos) hasta el próximo chequeo.
 * - Claves de respaldo (ODDS_API_KEY_2, ODDS_API_KEY_3, ODDS_API_KEYS): si una
 *   clave responde 401/402/429 o se queda sin saldo, se prueba la siguiente.
 * - Copia de respaldo de 36 h por consulta: si ninguna clave puede responder,
 *   se sirven los últimos partidos/cuotas guardados (x-ganaplay-cache: STALE).
 * - Modo "solo caché" (cabecera x-ganaplay-mode: cache-only): responde con lo
 *   guardado y nunca consulta a la API (no gasta créditos).
 */

import {
  accountStatus,
  apiSportsGet,
  ApiSportsError,
  BOARD_TTL,
  bogotaDate,
  buildBoard,
  classify,
  dailyLimit,
  diagnosticFootballEvents,
  diagnosticGet,
  nextBogotaMidnight,
  normalizePrediction,
  normalizeResult,
  RESULT_FINAL_TTL,
  RESULT_OPEN_TTL,
  perMinuteLimit,
  RESEARCH_RESERVE,
  RESEARCH_TTL,
  type DiagnosticStep,
  type ApiSportsCode,
  type ApiSportsEnv,
  type ApiSportsSport,
  type Budget,
} from './apisports'

/* ------------------------------------------------------------------ */
/* Tipos mínimos del runtime de Workers (sin dependencias extra)       */
/* ------------------------------------------------------------------ */

interface KVNamespace {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}

interface AssetsBinding {
  fetch(request: Request): Promise<Response>
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void
}

export interface Env extends ApiSportsEnv {
  ASSETS: AssetsBinding
  /**
   * Orden de proveedores de cuotas, separados por comas. Por defecto
   * "theoddsapi,apisports" (API-Sports como respaldo automático).
   */
  ODDS_PROVIDER_ORDER?: string
  /** Secreto: `npx wrangler secret put ODDS_API_KEY`. */
  ODDS_API_KEY?: string
  /** Claves de respaldo opcionales (secretos), en orden de uso. */
  ODDS_API_KEY_2?: string
  ODDS_API_KEY_3?: string
  /** Más claves de respaldo, separadas por comas (secreto). */
  ODDS_API_KEYS?: string
  /** Opcional: base de The Odds API (por defecto https://api.the-odds-api.com/v4). */
  ODDS_API_URL?: string
  /** Opcional (recomendado en workers.dev): KV para la caché compartida. */
  ODDS_CACHE?: KVNamespace
}

declare const caches: { default: Cache }

/* ------------------------------------------------------------------ */
/* Reglas                                                              */
/* ------------------------------------------------------------------ */

const DEFAULT_UPSTREAM = 'https://api.the-odds-api.com/v4'
const PREFIX = '/api/odds/'

/** Clave de liga de The Odds API (p. ej. soccer_spain_copa_del_rey). */
const SPORT_KEY = '[a-z0-9_]{2,80}'

interface Route {
  pattern: RegExp
  /** Segundos de caché compartida. */
  ttl: number
  /** true si el endpoint descuenta créditos. */
  costly: boolean
  params: string[]
}

const ROUTES: Route[] = [
  { pattern: /^sports$/, ttl: 60 * 60, costly: false, params: ['all'] },
  {
    pattern: new RegExp(`^sports/${SPORT_KEY}/events$`),
    ttl: 15 * 60,
    costly: false,
    params: ['commenceTimeFrom', 'commenceTimeTo', 'dateFormat'],
  },
  {
    pattern: new RegExp(`^sports/${SPORT_KEY}/odds$`),
    ttl: 20 * 60,
    costly: true,
    params: ['regions', 'markets', 'oddsFormat', 'dateFormat', 'commenceTimeFrom', 'commenceTimeTo'],
  },
  {
    pattern: new RegExp(`^sports/${SPORT_KEY}/scores$`),
    ttl: 15 * 60,
    costly: true,
    params: ['daysFrom', 'dateFormat'],
  },
]

/** Valores permitidos (limitan el costo de cada consulta). */
const ALLOWED_VALUES: Record<string, RegExp> = {
  all: /^(true|false)$/,
  regions: /^(eu|us|uk|au)(,(eu|us|uk|au)){0,1}$/,
  markets: /^(h2h|totals|spreads)(,(h2h|totals|spreads)){0,2}$/,
  oddsFormat: /^(decimal|american)$/,
  dateFormat: /^(iso|unix)$/,
  commenceTimeFrom: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
  commenceTimeTo: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
  daysFrom: /^[1-3]$/,
}

/** Con créditos agotados se vuelve a probar cada 30 min (por si se recargan). */
const OUT_OF_CREDITS_TTL = 30 * 60
/** Clave inválida: se vuelve a probar cada 10 min (por si se corrige el secreto). */
const INVALID_KEY_TTL = 10 * 60
/** Un error de red o 5xx se recuerda 60 s para no repetir la consulta en ráfaga. */
const ERROR_TTL = 60
/** 429 (límite de frecuencia): esa clave descansa 60 s y se usa la siguiente. */
const RATE_LIMIT_TTL = 60
/** Bloque de redondeo del inicio de la ventana de partidos. */
const WINDOW_SLOT_MS = 15 * 60 * 1000
/** Copia de respaldo: últimos partidos/cuotas buenos de cada consulta (36 h). */
const STALE_TTL = 36 * 60 * 60
/** Estados que indican que la API no pudo responder (no que la consulta sea mala). */
const UNAVAILABLE_STATUS = new Set([401, 402, 429, 500, 502, 503, 504])

type QuotaCode = 'OUT_OF_USAGE_CREDITS' | 'INVALID_KEY' | 'RATE_LIMITED'

interface QuotaBlock {
  code: QuotaCode
  until: number
  message: string
}

interface CachedBody {
  status: number
  body: string
  remaining: string | null
  used: string | null
  savedAt: number
  expiresAt: number
}

/* ------------------------------------------------------------------ */
/* Estado del isolate (complementa la caché persistente)               */
/* ------------------------------------------------------------------ */

const memory = new Map<string, CachedBody>()
const inFlight = new Map<string, Promise<CachedBody>>()
/** Bloqueos por clave, identificada por un hash corto (nunca por la clave). */
const keyBlocks = new Map<string, QuotaBlock>()
const lastQuota = new Map<string, { remaining: string | null; used: string | null; at: number }>()
const keyIds = new Map<string, string>()

const QUOTA_KV_KEY = 'quota-block'
const CACHE_ORIGIN = 'https://ganaplay-odds-cache.internal/'

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function json(status: number, payload: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra,
    },
  })
}

function errorResponse(status: number, code: string, message: string): Response {
  return json(status, { error_code: code, message }, { 'x-ganaplay-error': code })
}

function quotaHeaders(entry: Pick<CachedBody, 'remaining' | 'used'>): Record<string, string> {
  const headers: Record<string, string> = {}
  if (entry.remaining !== null) headers['x-requests-remaining'] = entry.remaining
  if (entry.used !== null) headers['x-requests-used'] = entry.used
  return headers
}

/** Claves configuradas, en orden: principal y respaldos (sin duplicados). */
function apiKeys(env: Env): string[] {
  const list = [env.ODDS_API_KEY, env.ODDS_API_KEY_2, env.ODDS_API_KEY_3, ...(env.ODDS_API_KEYS ?? '').split(',')]
    .map((key) => (key ?? '').trim())
    .filter((key) => key.length > 0)
  return [...new Set(list)]
}

/**
 * Identificador de una clave: 12 caracteres de su SHA-256. Sirve para
 * recordar su bloqueo aunque cambie el orden de las claves, sin revelarla.
 */
async function keyId(key: string): Promise<string> {
  const known = keyIds.get(key)
  if (known) return known
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const id = [...new Uint8Array(digest)]
    .slice(0, 6)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  keyIds.set(key, id)
  return id
}

function blockKvKey(id: string): string {
  return `${QUOTA_KV_KEY}:${id}`
}

async function readKeyBlock(env: Env, key: string): Promise<QuotaBlock | null> {
  const now = Date.now()
  const id = await keyId(key)
  const local = keyBlocks.get(id)
  if (local && local.until > now) return local
  keyBlocks.delete(id)
  if (!env.ODDS_CACHE) return null
  try {
    const raw = await env.ODDS_CACHE.get(blockKvKey(id))
    const parsed = raw ? (JSON.parse(raw) as QuotaBlock) : null
    if (parsed && parsed.until > now) {
      keyBlocks.set(id, parsed)
      return parsed
    }
  } catch {
    // KV no disponible: se sigue con el estado en memoria.
  }
  return null
}

async function setKeyBlock(env: Env, ctx: ExecutionContext, key: string, block: QuotaBlock): Promise<void> {
  const id = await keyId(key)
  keyBlocks.set(id, block)
  if (!env.ODDS_CACHE) return
  const ttl = Math.max(60, Math.ceil((block.until - Date.now()) / 1000))
  ctx.waitUntil(env.ODDS_CACHE.put(blockKvKey(id), JSON.stringify(block), { expirationTtl: ttl }).catch(() => {}))
}

function blockFor(code: QuotaCode, now: number): QuotaBlock {
  switch (code) {
    case 'OUT_OF_USAGE_CREDITS':
      return { code, until: now + OUT_OF_CREDITS_TTL * 1000, message: 'Créditos de The Odds API agotados.' }
    case 'INVALID_KEY':
      return {
        code,
        until: now + INVALID_KEY_TTL * 1000,
        message: 'La clave de The Odds API configurada en el servidor no es válida.',
      }
    default:
      return { code, until: now + RATE_LIMIT_TTL * 1000, message: 'The Odds API limitó las peticiones (429).' }
  }
}

/** ¿Puede esta clave atender la ruta? Sin créditos aún sirve para lo gratis. */
function keyUsable(block: QuotaBlock | null, route: Route): boolean {
  if (!block) return true
  if (block.code === 'OUT_OF_USAGE_CREDITS') return !route.costly
  return false
}

/** Bloqueo general: ninguna clave puede atender la ruta (el primero que aplique). */
async function routeBlock(env: Env, keys: string[], route: Route): Promise<QuotaBlock | null> {
  let first: QuotaBlock | null = null
  for (const key of keys) {
    const block = await readKeyBlock(env, key)
    if (keyUsable(block, route)) return null
    first ??= block
  }
  return first
}

/** Lee el error_code de The Odds API (viene en el cuerpo JSON). */
function upstreamErrorCode(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { error_code?: unknown }
    return typeof parsed.error_code === 'string' ? parsed.error_code : null
  } catch {
    return null
  }
}

async function readCache(env: Env, key: string): Promise<CachedBody | null> {
  const now = Date.now()
  const local = memory.get(key)
  if (local && local.expiresAt > now) return local

  try {
    const hit = await caches.default.match(new Request(CACHE_ORIGIN + encodeURIComponent(key)))
    if (hit) {
      const entry = (await hit.json()) as CachedBody
      if (entry.expiresAt > now) {
        memory.set(key, entry)
        return entry
      }
    }
  } catch {
    // Cache API no disponible (p. ej. vista previa): se prueba KV.
  }

  if (env.ODDS_CACHE) {
    try {
      const raw = await env.ODDS_CACHE.get(`odds:${key}`)
      const entry = raw ? (JSON.parse(raw) as CachedBody) : null
      if (entry && entry.expiresAt > now) {
        memory.set(key, entry)
        return entry
      }
    } catch {
      // KV no disponible.
    }
  }
  return null
}

function writeCache(env: Env, ctx: ExecutionContext, key: string, entry: CachedBody): void {
  memory.set(key, entry)
  if (memory.size > 300) memory.delete(memory.keys().next().value as string)
  const ttl = Math.max(60, Math.ceil((entry.expiresAt - Date.now()) / 1000))
  const response = new Response(JSON.stringify(entry), {
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` },
  })
  ctx.waitUntil(caches.default.put(new Request(CACHE_ORIGIN + encodeURIComponent(key)), response).catch(() => {}))
  if (env.ODDS_CACHE) {
    ctx.waitUntil(env.ODDS_CACHE.put(`odds:${key}`, JSON.stringify(entry), { expirationTtl: ttl }).catch(() => {}))
  }
}

/**
 * Clave de la copia de respaldo: la consulta sin la ventana de fechas, para
 * que siga sirviendo aunque la ventana avance. Los partidos ya empezados los
 * descarta la app al leerla.
 */
function staleKey(path: string, query: URLSearchParams): string {
  const rest = new URLSearchParams(query)
  rest.delete('commenceTimeFrom')
  rest.delete('commenceTimeTo')
  return `stale|${path}?${rest.toString()}`
}

/** Solo se guarda copia de respaldo de partidos y cuotas (no de marcadores). */
function keepsStale(path: string): boolean {
  return !path.endsWith('/scores')
}

function staleResponse(entry: CachedBody, reason: string): Response {
  return new Response(entry.body, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-ganaplay-cache': 'STALE',
      'x-ganaplay-saved-at': new Date(entry.savedAt).toISOString(),
      'x-ganaplay-cache-age': String(Math.round((Date.now() - entry.savedAt) / 1000)),
      'x-ganaplay-error': reason,
    },
  })
}

/* ------------------------------------------------------------------ */
/* Proxy                                                               */
/* ------------------------------------------------------------------ */

async function fetchWithKey(
  env: Env,
  path: string,
  query: URLSearchParams,
  key: string,
): Promise<{ status: number; body: string; remaining: string | null; used: string | null }> {
  const base = (env.ODDS_API_URL || DEFAULT_UPSTREAM).replace(/\/+$/, '')
  const url = new URL(`${base}/${path}`)
  query.forEach((value, name) => url.searchParams.set(name, value))
  url.searchParams.set('apiKey', key)
  try {
    const response = await fetch(url.toString(), { headers: { accept: 'application/json' } })
    const body = await response.text()
    return {
      status: response.status,
      // Sin la clave en el cuerpo (por si la API la repitiera).
      body: response.ok ? body : body.split(key).join('***'),
      remaining: response.headers.get('x-requests-remaining'),
      used: response.headers.get('x-requests-used'),
    }
  } catch {
    return {
      status: 502,
      body: JSON.stringify({ error_code: 'UPSTREAM_UNREACHABLE', message: 'No se pudo conectar con The Odds API.' }),
      remaining: null,
      used: null,
    }
  }
}

/** Código de cuota de una respuesta fallida (o null si no es un problema de la clave). */
function failedKeyCode(status: number, body: string): QuotaCode | null {
  const code = upstreamErrorCode(body)
  if (code === 'OUT_OF_USAGE_CREDITS' || code === 'INVALID_KEY') return code
  if (status === 402) return 'OUT_OF_USAGE_CREDITS'
  if (status === 401) return 'INVALID_KEY'
  if (status === 429) return 'RATE_LIMITED'
  return null
}

/**
 * Consulta The Odds API probando las claves en orden: la que responde por
 * cuota (401/402/429 o sin saldo) queda bloqueada y se pasa a la siguiente.
 */
async function fetchUpstream(
  env: Env,
  ctx: ExecutionContext,
  path: string,
  query: URLSearchParams,
  route: Route,
): Promise<CachedBody> {
  const keys = apiKeys(env)
  let last: CachedBody | null = null

  for (const key of keys) {
    if (!keyUsable(await readKeyBlock(env, key), route)) continue
    const now = Date.now()
    const result = await fetchWithKey(env, path, query, key)
    if (result.remaining !== null || result.used !== null) {
      lastQuota.set(await keyId(key), { remaining: result.remaining, used: result.used, at: now })
    }

    if (result.status === 200) {
      // Última unidad gastada: esta clave deja de usarse para lo que cuesta.
      if (result.remaining !== null && Number(result.remaining) <= 0) {
        await setKeyBlock(env, ctx, key, blockFor('OUT_OF_USAGE_CREDITS', now))
      }
      const entry: CachedBody = { ...result, status: 200, savedAt: now, expiresAt: now + route.ttl * 1000 }
      writeCache(env, ctx, `${path}?${query.toString()}`, entry)
      if (keepsStale(path)) writeCache(env, ctx, staleKey(path, query), { ...entry, expiresAt: now + STALE_TTL * 1000 })
      return entry
    }

    const ttl = result.status === 404 || result.status === 422 ? route.ttl : ERROR_TTL
    last = { ...result, savedAt: now, expiresAt: now + ttl * 1000 }
    const code = failedKeyCode(result.status, result.body)
    // 404/422/5xx no dependen de la clave: no tiene sentido probar otra.
    if (!code) return last
    await setKeyBlock(env, ctx, key, blockFor(code, now))
  }

  if (last) return last
  const block = await routeBlock(env, keys, route)
  const code = block?.code ?? 'OUT_OF_USAGE_CREDITS'
  const now = Date.now()
  return {
    status: code === 'INVALID_KEY' ? 401 : code === 'RATE_LIMITED' ? 429 : 402,
    body: JSON.stringify({ error_code: code, message: block?.message ?? 'Sin claves disponibles.' }),
    remaining: null,
    used: null,
    savedAt: now,
    expiresAt: now + ERROR_TTL * 1000,
  }
}

/* ------------------------------------------------------------------ */
/* API-Sports (respaldo)                                               */
/* ------------------------------------------------------------------ */

const PROVIDERS = ['theoddsapi', 'apisports'] as const
type Provider = (typeof PROVIDERS)[number]

function providerOrder(env: Env): Provider[] {
  const wanted = (env.ODDS_PROVIDER_ORDER ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase().replace(/[^a-z]/g, ''))
    .filter((item): item is Provider => (PROVIDERS as readonly string[]).includes(item))
  const order = [...new Set(wanted)]
  for (const provider of PROVIDERS) if (!order.includes(provider)) order.push(provider)
  return order
}

const APISPORTS_BLOCK_KEY = 'apisports-block'
interface ApiSportsBlock {
  code: ApiSportsCode
  until: number
  message: string
  /** Hash corto de la clave bloqueada: otra clave (corregida) no hereda el bloqueo. */
  keyId: string
}
let apiSportsBlock = null as ApiSportsBlock | null
const apiSportsUsed = new Map<string, number>()

async function readApiSportsBlock(env: Env): Promise<ApiSportsBlock | null> {
  const now = Date.now()
  const key = env.APISPORTS_KEY?.trim()
  if (!key) return null
  const id = await keyId(key)
  if (apiSportsBlock && apiSportsBlock.until > now && apiSportsBlock.keyId === id) return apiSportsBlock
  apiSportsBlock = null
  if (!env.ODDS_CACHE) return null
  try {
    const raw = await env.ODDS_CACHE.get(APISPORTS_BLOCK_KEY)
    const parsed = raw ? (JSON.parse(raw) as ApiSportsBlock) : null
    // Bloqueos de versiones anteriores que tomaron el límite POR MINUTO como
    // cupo diario: se ignoran (el límite por minuto dura un minuto).
    const misread = parsed?.code === 'APISPORTS_LIMIT' && classify(parsed.message) === 'APISPORTS_RATE_LIMITED'
    if (parsed && parsed.until > now && parsed.keyId === id && !misread) apiSportsBlock = parsed
  } catch {
    // KV no disponible.
  }
  return apiSportsBlock
}

async function setApiSportsBlock(env: Env, ctx: ExecutionContext, code: ApiSportsCode, message: string): Promise<void> {
  const key = env.APISPORTS_KEY?.trim()
  if (!key) return
  const now = Date.now()
  // Cupo diario: hasta la medianoche de Colombia. Clave o límite por minuto: un rato.
  const until =
    code === 'APISPORTS_LIMIT'
      ? nextBogotaMidnight(now)
      : now + (code === 'APISPORTS_RATE_LIMITED' ? RATE_LIMIT_TTL : INVALID_KEY_TTL) * 1000
  apiSportsBlock = { code, until, message, keyId: await keyId(key) }
  if (!env.ODDS_CACHE) return
  const ttl = Math.max(60, Math.ceil((until - now) / 1000))
  ctx.waitUntil(env.ODDS_CACHE.put(APISPORTS_BLOCK_KEY, JSON.stringify(apiSportsBlock), { expirationTtl: ttl }).catch(() => {}))
}

/** Contador del día: se carga de KV una sola vez por isolate y luego se lleva en memoria. */
const usedLoads = new Map<string, Promise<void>>()

async function usedToday(env: Env, day: string): Promise<number> {
  let load = usedLoads.get(day)
  if (!load) {
    load = (async () => {
      if (!env.ODDS_CACHE) return
      try {
        const stored = Number.parseInt((await env.ODDS_CACHE.get(`apisports-used:${day}`)) ?? '0', 10) || 0
        apiSportsUsed.set(day, Math.max(apiSportsUsed.get(day) ?? 0, stored))
      } catch {
        // KV no disponible: cuenta en memoria.
      }
    })()
    usedLoads.set(day, load)
  }
  await load
  return apiSportsUsed.get(day) ?? 0
}

/** Consultas a API-Sports de a una, con una pausa corta entre ellas (sin ráfagas). */
let apiSportsGate: Promise<void> = Promise.resolve()
const API_SPORTS_GAP_MS = 250
/** Momentos de las consultas del último minuto (límite por minuto del plan). */
const apiSportsMinute: number[] = []

function nextApiSportsSlot(): Promise<void> {
  const slot = apiSportsGate.then(() => new Promise<void>((resolve) => setTimeout(resolve, API_SPORTS_GAP_MS)))
  apiSportsGate = slot
  return slot
}

/** Cupo propio: diario (America/Bogota, compartido en KV) y por minuto. */
function dailyBudget(env: Env, ctx: ExecutionContext): Budget {
  return {
    async take() {
      await nextApiSportsSlot()
      const now = Date.now()
      while (apiSportsMinute.length > 0 && now - apiSportsMinute[0] > 60_000) apiSportsMinute.shift()
      if (apiSportsMinute.length >= perMinuteLimit(env)) return 'minute'
      const day = bogotaDate(now)
      const used = await usedToday(env, day)
      if (used >= dailyLimit(env)) return 'day'
      // Se suma en memoria antes de cualquier otra espera: sin carreras.
      apiSportsUsed.set(day, used + 1)
      apiSportsMinute.push(now)
      if (env.ODDS_CACHE) {
        ctx.waitUntil(
          env.ODDS_CACHE.put(`apisports-used:${day}`, String(used + 1), { expirationTtl: 2 * 24 * 60 * 60 }).catch(() => {}),
        )
      }
      return 'ok'
    },
    async report(remaining) {
      // Cupo casi agotado según la API: pausa corta. El agotamiento real del
      // día llega como error "requests" y ese sí bloquea hasta la medianoche.
      if (remaining !== null && remaining <= 0) {
        await setApiSportsBlock(env, ctx, 'APISPORTS_RATE_LIMITED', 'API-Sports informa 0 consultas restantes.')
      }
    },
  }
}

function apiSportsStatus(code: ApiSportsCode): number {
  if (code === 'APISPORTS_LIMIT' || code === 'APISPORTS_PLAN') return 402
  if (code === 'APISPORTS_INVALID_KEY') return 401
  if (code === 'APISPORTS_RATE_LIMITED') return 429
  if (code === 'APISPORTS_MISSING_KEY') return 503
  return 502
}

/**
 * GET /api/odds/apisports/board?sport=futbol|baloncesto&date=YYYY-MM-DD
 * Partidos con cuotas del día (America/Bogota) en el formato de The Odds API.
 */
async function handleApiSportsBoard(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const sport = url.searchParams.get('sport')
  const date = url.searchParams.get('date') ?? ''
  if (sport !== 'futbol' && sport !== 'baloncesto') {
    return errorResponse(400, 'PARAM_NOT_ALLOWED', 'Deporte no disponible en API-Sports (solo futbol o baloncesto).')
  }
  // Solo hoy, mañana o pasado (hora de Colombia): nadie puede gastar el cupo en otras fechas.
  const today = bogotaDate(Date.now())
  const allowed = [0, 1, 2].map((days) => bogotaDate(Date.parse(`${today}T12:00:00Z`) + days * 24 * 60 * 60 * 1000 + 5 * 60 * 60 * 1000))
  if (!allowed.includes(date)) return errorResponse(400, 'PARAM_NOT_ALLOWED', 'Fecha no permitida.')

  const key = `apisports/board?date=${date}&sport=${sport}`
  const staleKeyName = `stale|${key}`
  const stale = () => readCache(env, staleKeyName)
  const reply = (entry: CachedBody, cache: string) =>
    new Response(entry.body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-ganaplay-provider': 'API-Sports',
        'x-ganaplay-cache': cache,
        'x-ganaplay-cache-age': String(Math.round((Date.now() - entry.savedAt) / 1000)),
      },
    })

  const cached = await readCache(env, key)
  if (cached && cached.status === 200) return reply(cached, 'HIT')

  const fallback = async (code: string, status: number, message: string) => {
    const copy = await stale()
    if (copy) {
      const response = staleResponse(copy, code)
      response.headers.set('x-ganaplay-provider', 'API-Sports')
      return response
    }
    return errorResponse(status, code, message)
  }

  if (request.headers.get('x-ganaplay-mode') === 'cache-only') {
    return fallback('NO_CACHED_DATA', 404, 'No hay datos guardados para esta consulta.')
  }
  if (!env.APISPORTS_KEY?.trim()) {
    return fallback('APISPORTS_MISSING_KEY', 503, 'Falta el secreto APISPORTS_KEY en el Worker.')
  }
  const block = await readApiSportsBlock(env)
  if (block) return fallback(block.code, apiSportsStatus(block.code), block.message)

  let pending = inFlight.get(key)
  if (!pending) {
    const build = async (): Promise<CachedBody> => {
      const now = Date.now()
      try {
        const { events, partial } = await buildBoard(env, sport as ApiSportsSport, date, dailyBudget(env, ctx))
        // Tablero incompleto (límite por minuto): se guarda 5 min y luego se completa.
        const ttl = partial ? 5 * 60 : events.length > 0 ? BOARD_TTL[sport as ApiSportsSport] : 60 * 60
        const entry: CachedBody = { status: 200, body: JSON.stringify(events), remaining: null, used: null, savedAt: now, expiresAt: now + ttl * 1000 }
        writeCache(env, ctx, key, entry)
        recordOutcome(env, ctx, sport as ApiSportsSport, {
          fecha: date,
          estado: events.length > 0 ? 'con-cuotas' : 'sin-cuotas',
          partidosConCuotas: events.length,
          codigo: partial ? 'PARCIAL' : null,
          http: 200,
          mensaje: events.length > 0 ? 'ok' : 'API-Sports respondió sin cuotas para partidos por jugar de esta fecha.',
          at: new Date(now).toISOString(),
        })
        if (events.length > 0) writeCache(env, ctx, staleKeyName, { ...entry, expiresAt: now + STALE_TTL * 1000 })
        return entry
      } catch (error) {
        const code: ApiSportsCode = error instanceof ApiSportsError ? error.code : 'APISPORTS_UNAVAILABLE'
        const message = error instanceof ApiSportsError ? error.message : 'Error al consultar API-Sports.'
        // El plan sin acceso a una consulta no bloquea al otro deporte: solo se
        // recuerda el error de este tablero unas horas para no repetirlo.
        if (code === 'APISPORTS_LIMIT' || code === 'APISPORTS_INVALID_KEY' || code === 'APISPORTS_RATE_LIMITED') {
          await setApiSportsBlock(env, ctx, code, message)
        }
        const ttl = code === 'APISPORTS_PLAN' ? BOARD_TTL[sport as ApiSportsSport] : ERROR_TTL
        recordOutcome(env, ctx, sport as ApiSportsSport, {
          fecha: date,
          estado: 'error',
          partidosConCuotas: 0,
          codigo: code,
          http: error instanceof ApiSportsError ? error.upstreamHttp : null,
          mensaje: message,
          at: new Date(now).toISOString(),
        })
        return {
          status: apiSportsStatus(code),
          // Diagnóstico claro (sin la clave): código, texto de la API y qué hacer.
          body: JSON.stringify({ error_code: code, message, provider: 'API-Sports', diagnostico: '/api/odds/apisports/diagnose?sport=' + sport }),
          remaining: null,
          used: null,
          savedAt: now,
          expiresAt: now + ttl * 1000,
        }
      }
    }
    pending = build().finally(() => inFlight.delete(key))
    inFlight.set(key, pending)
  }
  const entry = await pending
  if (entry.status === 200) return reply(entry, 'MISS')
  memory.set(key, entry)
  const code = upstreamErrorCode(entry.body) ?? 'APISPORTS_UNAVAILABLE'
  const message = (() => {
    try {
      return String((JSON.parse(entry.body) as { message?: unknown }).message ?? code)
    } catch {
      return code
    }
  })()
  return fallback(code, entry.status, message)
}

/**
 * GET /api/odds/apisports/research?fixture=ID
 * Investigación previa de un partido de fútbol (forma, promedios, H2H y % 1X2)
 * con /predictions de API-Football: UNA consulta por partido, guardada 24 h
 * (más una copia de respaldo de 3 días). Solo gasta cupo si quedan más de
 * RESEARCH_RESERVE consultas del día (los tableros de cuotas van primero).
 */
interface LookupBuild {
  /** null = API-Sports no tiene el dato (se recuerda como 404 por `ttl`). */
  payload: unknown
  ttl: number
}

interface LookupOptions {
  key: string
  /** Mensajes y códigos propios de la ruta. */
  unavailable: string
  noCache: string
  notFound: { code: string; message: string; ttl: number }
  budget: { code: string; message: string }
  build: (budget: Budget) => Promise<LookupBuild>
}

/**
 * Consulta puntual a API-Sports (investigación, resultado de un partido)
 * con caché de KV, copia "stale" de 3 días, errores recordados (sin
 * reintentar antes de que caduquen) y reserva de cupo para los tableros.
 */
async function apiSportsLookup(request: Request, env: Env, ctx: ExecutionContext, options: LookupOptions): Promise<Response> {
  const { key } = options
  const staleKeyName = `stale|${key}`
  const reply = (entry: CachedBody, cache: string) =>
    new Response(entry.body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-ganaplay-provider': 'API-Sports',
        'x-ganaplay-cache': cache,
        'x-ganaplay-cache-age': String(Math.round((Date.now() - entry.savedAt) / 1000)),
      },
    })
  const cached = await readCache(env, key)
  if (cached && cached.status === 200) return reply(cached, 'HIT')

  const fallback = async (code: string, status: number, message: string) => {
    const copy = await readCache(env, staleKeyName)
    if (copy) {
      const response = staleResponse(copy, code)
      response.headers.set('x-ganaplay-provider', 'API-Sports')
      return response
    }
    return errorResponse(status, code, message)
  }
  // Error reciente (429, sin datos…): no se vuelve a consultar hasta que caduque.
  if (cached) return fallback(upstreamErrorCode(cached.body) ?? 'APISPORTS_UNAVAILABLE', cached.status, options.unavailable)
  if (request.headers.get('x-ganaplay-mode') === 'cache-only') {
    return fallback('NO_CACHED_DATA', 404, options.noCache)
  }
  if (!env.APISPORTS_KEY?.trim()) return fallback('APISPORTS_MISSING_KEY', 503, 'Falta el secreto APISPORTS_KEY en el Worker.')
  const block = await readApiSportsBlock(env)
  if (block) return fallback(block.code, apiSportsStatus(block.code), block.message)
  // Cupo reservado para los tableros de cuotas: la consulta puntual espera.
  if ((await usedToday(env, bogotaDate(Date.now()))) >= dailyLimit(env) - RESEARCH_RESERVE) {
    return fallback(options.budget.code, 409, options.budget.message)
  }

  let pending = inFlight.get(key)
  if (!pending) {
    const build = async (): Promise<CachedBody> => {
      const now = Date.now()
      try {
        const { payload, ttl } = await options.build(dailyBudget(env, ctx))
        if (!payload) {
          const { code, message, ttl: missTtl } = options.notFound
          return { status: 404, body: JSON.stringify({ error_code: code, message }), remaining: null, used: null, savedAt: now, expiresAt: now + missTtl * 1000 }
        }
        const entry: CachedBody = { status: 200, body: JSON.stringify(payload), remaining: null, used: null, savedAt: now, expiresAt: now + ttl * 1000 }
        writeCache(env, ctx, key, entry)
        writeCache(env, ctx, staleKeyName, { ...entry, expiresAt: now + Math.max(ttl, 3 * 24 * 60 * 60) * 1000 })
        return entry
      } catch (error) {
        const code: ApiSportsCode = error instanceof ApiSportsError ? error.code : 'APISPORTS_UNAVAILABLE'
        const message = error instanceof ApiSportsError ? error.message : 'Error al consultar API-Sports.'
        if (code === 'APISPORTS_LIMIT' || code === 'APISPORTS_INVALID_KEY' || code === 'APISPORTS_RATE_LIMITED') {
          await setApiSportsBlock(env, ctx, code, message)
        }
        return {
          status: apiSportsStatus(code),
          body: JSON.stringify({ error_code: code, message, provider: 'API-Sports' }),
          remaining: null,
          used: null,
          savedAt: now,
          expiresAt: now + (code === 'APISPORTS_PLAN' ? options.notFound.ttl : ERROR_TTL) * 1000,
        }
      }
    }
    pending = build().finally(() => inFlight.delete(key))
    inFlight.set(key, pending)
  }
  const entry = await pending
  if (entry.status === 200) return reply(entry, 'MISS')
  // El error se recuerda en memoria (sin volver a consultar enseguida).
  memory.set(key, entry)
  const code = upstreamErrorCode(entry.body) ?? 'APISPORTS_UNAVAILABLE'
  const message = (() => {
    try {
      return String((JSON.parse(entry.body) as { message?: unknown }).message ?? code)
    } catch {
      return code
    }
  })()
  return fallback(code, entry.status, message)
}

async function handleApiSportsResearch(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const fixture = url.searchParams.get('fixture') ?? ''
  if (!/^\d{1,10}$/.test(fixture)) return errorResponse(400, 'PARAM_NOT_ALLOWED', 'Partido no válido.')
  return apiSportsLookup(request, env, ctx, {
    key: `apisports/research?fixture=${fixture}`,
    unavailable: 'Investigación de API-Sports no disponible por ahora.',
    noCache: 'No hay investigación guardada para este partido.',
    notFound: { code: 'NO_RESEARCH', message: 'API-Sports no tiene estadísticas de este partido.', ttl: RESEARCH_TTL },
    budget: { code: 'RESEARCH_BUDGET', message: 'Cupo de API-Sports reservado para las cuotas: la investigación usa ESPN.' },
    build: async (budget) => {
      const items = await apiSportsGet(env, 'futbol', 'predictions', { fixture }, budget)
      return { payload: normalizePrediction(fixture, items[0]), ttl: RESEARCH_TTL }
    },
  })
}

/**
 * Resultado de un partido de API-Sports por id (fútbol: /fixtures?id=,
 * baloncesto: /games?id=) para liquidar parleys cuando ESPN no lo tiene.
 * Final: 30 días en caché; sin terminar: 20 minutos.
 */
async function handleApiSportsResult(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const id = url.searchParams.get('id') ?? ''
  const sport = url.searchParams.get('sport') ?? 'futbol'
  if (!/^\d{1,10}$/.test(id) || (sport !== 'futbol' && sport !== 'baloncesto')) {
    return errorResponse(400, 'PARAM_NOT_ALLOWED', 'Partido no válido.')
  }
  return apiSportsLookup(request, env, ctx, {
    key: `apisports/result?sport=${sport}&id=${id}`,
    unavailable: 'Resultado de API-Sports no disponible por ahora.',
    noCache: 'No hay resultado guardado para este partido.',
    notFound: { code: 'NO_RESULT', message: 'API-Sports no tiene este partido.', ttl: RESULT_OPEN_TTL },
    budget: { code: 'RESULT_BUDGET', message: 'Cupo de API-Sports reservado para las cuotas: el resultado se busca en ESPN.' },
    build: async (budget) => {
      const items = await apiSportsGet(env, sport, sport === 'futbol' ? 'fixtures' : 'games', { id }, budget)
      const payload = normalizeResult(sport, id, items[0])
      return { payload, ttl: payload?.status === 'finished' ? RESULT_FINAL_TTL : RESULT_OPEN_TTL }
    },
  })
}

/** Último resultado de un tablero por deporte (sin secretos), para /status. */
interface BoardOutcome {
  fecha: string
  estado: 'con-cuotas' | 'sin-cuotas' | 'error'
  partidosConCuotas: number
  codigo: string | null
  http: number | null
  mensaje: string
  at: string
}
const boardOutcomes = new Map<string, BoardOutcome>()

function recordOutcome(env: Env, ctx: ExecutionContext, sport: ApiSportsSport, outcome: BoardOutcome): void {
  boardOutcomes.set(sport, outcome)
  if (env.ODDS_CACHE) {
    ctx.waitUntil(
      env.ODDS_CACHE.put(`apisports-last:${sport}`, JSON.stringify(outcome), { expirationTtl: 3 * 24 * 60 * 60 }).catch(() => {}),
    )
  }
}

async function readOutcome(env: Env, sport: ApiSportsSport): Promise<BoardOutcome | null> {
  const local = boardOutcomes.get(sport)
  if (local) return local
  if (!env.ODDS_CACHE) return null
  try {
    const stored = await env.ODDS_CACHE.get(`apisports-last:${sport}`)
    return stored ? (JSON.parse(stored) as BoardOutcome) : null
  } catch {
    return null
  }
}

/** Frase clara (sin secretos) sobre por qué API-Sports da o no da cuotas. */
async function apiSportsSummary(env: Env): Promise<string> {
  if (env.APISPORTS_KEY === undefined) return 'No se detectó APISPORTS_KEY en el Worker (secreto ausente).'
  if (!env.APISPORTS_KEY.trim()) return 'APISPORTS_KEY existe pero está vacío: vuelve a crearlo con `npx wrangler secret put APISPORTS_KEY`.'
  const block = await readApiSportsBlock(env)
  if (block) return `API-Sports en pausa hasta ${new Date(block.until).toISOString()} (${block.code}): ${block.message}`
  const parts: string[] = []
  for (const sport of ['futbol', 'baloncesto'] as const) {
    const outcome = await readOutcome(env, sport)
    const label = sport === 'futbol' ? 'Fútbol' : 'Baloncesto'
    if (!outcome) parts.push(`${label}: sin consultas todavía`)
    else if (outcome.estado === 'error') parts.push(
        `${label} (${outcome.fecha}): ${outcome.http === 200 ? 'HTTP 200 con error de la API' : outcome.http ? `error HTTP ${outcome.http}` : 'error'} (${outcome.codigo ?? 'sin código'}) · ${outcome.mensaje}`,
      )
    else if (outcome.estado === 'sin-cuotas') parts.push(`${label} (${outcome.fecha}): respondió sin cuotas para partidos por jugar`)
    else parts.push(`${label} (${outcome.fecha}): ${outcome.partidosConCuotas} partidos con cuotas`)
  }
  return `${parts.join('. ')}. Tenis: API-Sports no lo ofrece.`
}

let lastDiagnose = 0
const DIAGNOSE_GAP_MS = 2 * 60 * 1000

/**
 * GET /api/odds/apisports/diagnose?sport=futbol|baloncesto
 * Hace 2 consultas reales a API-Sports (partidos del día y sus cuotas) y
 * devuelve exactamente lo que respondió: HTTP, errores, límites, resultados y
 * una muestra de la forma de los datos. Nunca incluye la clave. Máximo una vez
 * cada 2 minutos (cuenta en el cupo diario).
 */
async function handleApiSportsDiagnose(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (url.searchParams.get('sport') === 'tenis') {
    return json(200, {
      proveedor: 'API-Sports',
      deporte: 'tenis',
      conclusion: 'API-Sports no ofrece tenis en esta integración: el tenis solo llega por The Odds API o con cuota manual.',
    })
  }
  const sport: ApiSportsSport = url.searchParams.get('sport') === 'baloncesto' ? 'baloncesto' : 'futbol'
  const key = env.APISPORTS_KEY ?? ''
  const trimmed = key.trim()
  const clave = {
    configurada: trimmed.length > 0,
    longitud: trimmed.length,
    conEspaciosOComillas: key !== trimmed || /^["']|["']$/.test(trimmed),
    id: trimmed ? await keyId(trimmed) : null,
  }
  if (!trimmed) {
    return json(200, { proveedor: 'API-Sports', clave, conclusion: 'El Worker no recibe APISPORTS_KEY: crea el secreto con `npx wrangler secret put APISPORTS_KEY` y vuelve a publicar.' })
  }
  const now = Date.now()
  if (now - lastDiagnose < DIAGNOSE_GAP_MS) {
    return json(429, { proveedor: 'API-Sports', conclusion: 'Diagnóstico ya ejecutado hace menos de 2 minutos; espera un momento.' })
  }
  lastDiagnose = now

  const date = bogotaDate(now)
  const budget = dailyBudget(env, ctx)
  const steps: DiagnosticStep[] = []
  // Estado de la cuenta (no cuenta en el cupo): plan, si está activo y peticiones del día.
  const cuenta = await accountStatus(env, sport)
  const first = await diagnosticGet(env, sport, sport === 'futbol' ? 'fixtures' : 'games', { date, timezone: 'America/Bogota' }, budget)
  steps.push(first.step)
  let normalizados: number | null = null
  if (!first.step.errores && first.step.http === 200) {
    if (sport === 'futbol') {
      const odds = await diagnosticGet(env, sport, 'odds', { date, timezone: 'America/Bogota', page: '1' }, budget)
      steps.push(odds.step)
      normalizados = diagnosticFootballEvents(first.response, odds.response)
    } else {
      const game = first.response.find((item) => typeof item === 'object' && item !== null && 'id' in item) as { id?: unknown } | undefined
      if (game?.id !== undefined) {
        const odds = await diagnosticGet(env, sport, 'odds', { game: String(game.id) }, budget)
        steps.push(odds.step)
      }
    }
  }

  const failed = steps.find((step) => step.errores || (step.http !== null && step.http !== 200))
  const accountProblem = cuenta.errores
    ? `La cuenta de API-Sports responde con error en /status: ${cuenta.errores}.`
    : cuenta.http !== null && cuenta.http !== 200
      ? `La cuenta de API-Sports responde HTTP ${cuenta.http} en /status.`
      : cuenta.suscripcion?.activa === false
        ? `La suscripción de API-Sports (${cuenta.suscripcion.plan ?? 'plan'}) para ${sport === 'futbol' ? 'fútbol' : 'baloncesto'} no está activa: actívala en el panel de API-Sports.`
        : cuenta.http === 200 && !cuenta.suscripcion
          ? `API-Sports no informa una suscripción para ${sport === 'futbol' ? 'API-Football' : 'API-Basketball'} con esta clave: revisa en el panel de API-Sports que esa API esté suscrita (plan gratis) y activa.`
          : cuenta.peticiones?.limiteDia && (cuenta.peticiones.hoy ?? 0) >= cuenta.peticiones.limiteDia
            ? `Cupo diario de API-Sports agotado (${cuenta.peticiones.hoy}/${cuenta.peticiones.limiteDia}).`
            : null
  const prefix = accountProblem ? `${accountProblem} ` : ''
  const conclusion = prefix + (failed
    ? failed.tipoError === 'APISPORTS_RATE_LIMITED'
      ? failed.http !== null && Object.values(failed.limites).every((value) => value === null)
        ? 'API-Sports rechazó la primera consulta por "límite por minuto" sin enviar cabeceras de cupo: suele indicar que la API de este deporte no está suscrita/activa en la cuenta o que API-Sports limita la IP de Cloudflare. Revisa el panel de API-Sports.'
        : 'API-Sports limitó las consultas por minuto. Espera un minuto; la app ya espacia las consultas.'
      : failed.tipoError === 'APISPORTS_LIMIT'
        ? 'Se agotó el cupo diario de API-Sports: vuelve a estar disponible tras la medianoche (hora de Colombia) o con un plan mayor.'
        : failed.tipoError === 'APISPORTS_INVALID_KEY'
          ? 'API-Sports no acepta la clave: revisa APISPORTS_KEY (sin comillas ni espacios) y que la cuenta esté activa.'
          : failed.tipoError === 'APISPORTS_PLAN'
            ? 'El plan de API-Sports no da acceso a esta consulta (p. ej. temporada actual o cuotas en plan gratis).'
            : `API-Sports respondió con un error: ${failed.errores ?? `HTTP ${failed.http}`}`
    : sport === 'futbol' && normalizados === 0
      ? 'API-Sports responde bien, pero ninguna cuota de la primera página coincide con un partido por jugar de hoy (puede que aún no publique cuotas para hoy).'
      : accountProblem ? 'Las consultas de prueba sí respondieron.' : 'API-Sports responde correctamente.')
  return json(200, {
    proveedor: 'API-Sports',
    deporte: sport,
    fecha: date,
    clave,
    cuenta,
    consultasHoy: await usedToday(env, date),
    pasos: steps,
    partidosConCuotasNormalizados: normalizados,
    conclusion,
  })
}

async function handleOdds(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'GET') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Solo se permite GET.')
  const url = new URL(request.url)
  const path = url.pathname.slice(PREFIX.length).replace(/\/+$/, '')

  // Estado de la cuota para la app (no consulta a The Odds API).
  if (path === 'status') {
    const keys = apiKeys(env)
    const costly = ROUTES[2]
    const block = await routeBlock(env, keys, costly)
    const slots = await Promise.all(
      keys.map(async (key, index) => {
        const keyBlock = await readKeyBlock(env, key)
        const quota = lastQuota.get(await keyId(key))
        return {
          slot: index + 1,
          blocked: keyBlock ? { code: keyBlock.code, until: new Date(keyBlock.until).toISOString() } : null,
          remaining: quota?.remaining ?? null,
          used: quota?.used ?? null,
        }
      }),
    )
    return json(200, {
      configured: keys.length > 0,
      // Sin valores: solo si el Worker recibe cada secreto (vacío = creado sin contenido).
      secrets: {
        ODDS_API_KEY: env.ODDS_API_KEY === undefined ? 'ausente' : env.ODDS_API_KEY.trim() ? 'ok' : 'vacío',
        APISPORTS_KEY: env.APISPORTS_KEY === undefined ? 'ausente' : env.APISPORTS_KEY.trim() ? 'ok' : 'vacío',
      },
      keys: slots,
      blocked:
        keys.length > 0 && block
          ? { code: block.code, until: new Date(block.until).toISOString(), message: block.message }
          : null,
      remaining: slots[0]?.remaining ?? null,
      used: slots[0]?.used ?? null,
      sharedCache: env.ODDS_CACHE ? 'kv+cache' : 'cache',
      providers: {
        order: providerOrder(env),
        apisports: await (async () => {
          const apiBlock = await readApiSportsBlock(env)
          return {
            configured: Boolean(env.APISPORTS_KEY?.trim()),
            sports: ['futbol', 'baloncesto'],
            usedToday: await usedToday(env, bogotaDate(Date.now())),
            dailyLimit: dailyLimit(env),
            perMinute: perMinuteLimit(env),
            blocked: apiBlock
              ? { code: apiBlock.code, until: new Date(apiBlock.until).toISOString(), message: apiBlock.message }
              : null,
            ultimoResultado: {
              futbol: await readOutcome(env, 'futbol'),
              baloncesto: await readOutcome(env, 'baloncesto'),
              tenis: 'API-Sports no ofrece tenis en esta integración.',
            },
            diagnostico: await apiSportsSummary(env),
          }
        })(),
      },
    })
  }

  if (path === 'apisports/board') return handleApiSportsBoard(request, url, env, ctx)
  if (path === 'apisports/diagnose') return handleApiSportsDiagnose(url, env, ctx)
  if (path === 'apisports/research') return handleApiSportsResearch(request, url, env, ctx)
  if (path === 'apisports/result') return handleApiSportsResult(request, url, env, ctx)

  const route = ROUTES.find((item) => item.pattern.test(path))
  if (!route) return errorResponse(404, 'ROUTE_NOT_ALLOWED', 'Ruta no permitida.')
  const keys = apiKeys(env)
  const cacheOnly = request.headers.get('x-ganaplay-mode') === 'cache-only'

  // Parámetros normalizados (ordenados) y validados: nada fuera de la lista.
  const query = new URLSearchParams()
  const names = [...new Set([...url.searchParams.keys()])].filter((name) => name !== 'apiKey').sort()
  for (const name of names) {
    const value = url.searchParams.get(name) ?? ''
    if (!route.params.includes(name) || !(ALLOWED_VALUES[name]?.test(value) ?? true)) {
      return errorResponse(400, 'PARAM_NOT_ALLOWED', `Parámetro no permitido: ${name}`)
    }
    query.set(name, value)
  }
  // Inicio de la ventana redondeado a 15 min: la hora exacta cambiaría la
  // clave en cada consulta y anularía la caché compartida.
  const from = query.get('commenceTimeFrom')
  if (from) {
    const floored = Math.floor(Date.parse(from) / WINDOW_SLOT_MS) * WINDOW_SLOT_MS
    query.set('commenceTimeFrom', new Date(floored).toISOString().replace(/\.\d{3}Z$/, 'Z'))
  }
  const key = `${path}?${query.toString()}`

  // Copia de respaldo (partidos/cuotas de las últimas 36 h) para cuando la API no responde.
  const stale = async () => (keepsStale(path) ? readCache(env, staleKey(path, query)) : null)

  const cached = await readCache(env, key)
  // Error reciente de la API (guardado 60 s): mejor la copia de respaldo, si la hay.
  if (cached && cached.status !== 200 && UNAVAILABLE_STATUS.has(cached.status)) {
    const copy = await stale()
    if (copy) return staleResponse(copy, upstreamErrorCode(cached.body) ?? `HTTP_${cached.status}`)
  }
  if (cached) {
    return new Response(cached.body, {
      status: cached.status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-ganaplay-cache': 'HIT',
        'x-ganaplay-cache-age': String(Math.round((Date.now() - cached.savedAt) / 1000)),
        ...quotaHeaders(cached),
      },
    })
  }

  // Solo caché: la app ya sabe que no hay créditos; nunca se consulta la API.
  if (cacheOnly) {
    const copy = await stale()
    if (copy) return staleResponse(copy, 'CACHE_ONLY')
    return errorResponse(404, 'NO_CACHED_DATA', 'No hay datos guardados para esta consulta.')
  }

  if (keys.length === 0) {
    const copy = await stale()
    if (copy) return staleResponse(copy, 'MISSING_KEY')
    return errorResponse(503, 'MISSING_KEY', 'Falta el secreto ODDS_API_KEY en el Worker.')
  }

  // Ninguna clave puede atender la ruta: no se gastan más consultas.
  const block = await routeBlock(env, keys, route)
  if (block) {
    const copy = await stale()
    if (copy) return staleResponse(copy, block.code)
    const status = block.code === 'INVALID_KEY' ? 401 : block.code === 'RATE_LIMITED' ? 429 : 402
    return errorResponse(status, block.code, block.message)
  }

  // Consultas iguales simultáneas comparten una sola petición a The Odds API.
  let pending = inFlight.get(key)
  if (!pending) {
    pending = fetchUpstream(env, ctx, path, query, route).finally(() => inFlight.delete(key))
    inFlight.set(key, pending)
  }
  const entry = await pending
  if (entry.status !== 200) {
    const code = upstreamErrorCode(entry.body) ?? `HTTP_${entry.status}`
    // La API no pudo responder (créditos, clave, límite o caída): copia de respaldo.
    if (UNAVAILABLE_STATUS.has(entry.status)) {
      const copy = await stale()
      if (copy) return staleResponse(copy, code)
    }
    // Los errores breves también se recuerdan (evita reintentos en ráfaga).
    memory.set(key, entry)
    const status = code === 'OUT_OF_USAGE_CREDITS' ? 402 : entry.status
    return new Response(entry.body, {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-ganaplay-error': code,
        ...quotaHeaders(entry),
      },
    })
  }
  return new Response(entry.body, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-ganaplay-cache': 'MISS',
      ...quotaHeaders(entry),
    },
  })
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith(PREFIX)) {
      try {
        return await handleOdds(request, env, ctx)
      } catch {
        return errorResponse(500, 'PROXY_ERROR', 'Error interno del intermediario de cuotas.')
      }
    }
    if (url.pathname.startsWith('/api/')) return errorResponse(404, 'NOT_FOUND', 'Ruta no encontrada.')
    return env.ASSETS.fetch(request)
  },
}
