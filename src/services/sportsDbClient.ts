/**
 * Cliente compartido de TheSportsDB (API pública v1).
 *
 * - La clave pública "3" está desactivada; la gratuita vigente es "123".
 *   Se puede cambiar con VITE_THESPORTSDB_KEY.
 * - El plan gratuito admite ~30 consultas por minuto. Todas las consultas
 *   (escudos y centro de partidos) pasan por una sola cola con 2.2 s entre
 *   peticiones, y si la API no responde JSON se espera antes de reintentar.
 */

const API_KEY = (import.meta.env.VITE_THESPORTSDB_KEY ?? '').trim() || '123'
const API_BASE = `https://www.thesportsdb.com/api/v1/json/${encodeURIComponent(API_KEY)}`
const REQUEST_GAP_MS = 2200
const RATE_LIMIT_BACKOFF_MS = 30_000
const MAX_ATTEMPTS = 3
const REQUEST_TIMEOUT_MS = 8000

interface Job {
  path: string
  attempts: number
  resolve: (value: unknown | null) => void
}

const queue: Job[] = []
const inFlight = new Map<string, Promise<unknown | null>>()
let working = false

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

async function fetchOnce(path: string): Promise<unknown | null> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`${API_BASE}/${path}`, { signal: controller.signal })
    if (!response.ok) return null
    return JSON.parse(await response.text()) as unknown
  } catch {
    return null
  } finally {
    window.clearTimeout(timeout)
  }
}

async function work() {
  if (working) return
  working = true
  try {
    while (queue.length > 0) {
      const job = queue.shift()
      if (!job) break
      const payload = await fetchOnce(job.path)
      await sleep(REQUEST_GAP_MS)
      if (payload === null && job.attempts + 1 < MAX_ATTEMPTS) {
        // Probable límite de consultas: se reintenta al final de la cola.
        queue.push({ ...job, attempts: job.attempts + 1 })
        await sleep(RATE_LIMIT_BACKOFF_MS)
        continue
      }
      job.resolve(payload)
    }
  } finally {
    working = false
  }
}

/**
 * Consulta en cola. Devuelve el JSON o null si la API no respondió tras
 * varios intentos. Consultas idénticas simultáneas comparten resultado.
 */
export function sportsDbGet(
  path: string,
  options: { priority?: boolean } = {},
): Promise<unknown | null> {
  const pending = inFlight.get(path)
  if (pending) return pending

  const promise = new Promise<unknown | null>((resolve) => {
    // Las consultas prioritarias (marcadores) pasan delante de los escudos.
    if (options.priority) queue.unshift({ path, attempts: 0, resolve })
    else queue.push({ path, attempts: 0, resolve })
    void work()
  }).finally(() => inFlight.delete(path))

  inFlight.set(path, promise)
  return promise
}

/** Cantidad de consultas en espera (para mostrar progreso). */
export function sportsDbQueueSize(): number {
  return queue.length
}
