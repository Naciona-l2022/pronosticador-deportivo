import { useEffect, useSyncExternalStore } from 'react'
import { crestKey, crestSearchNames, knownCrest } from '../data/crests'
import type { Sport } from '../types'

/**
 * Búsqueda de escudos reales en TheSportsDB (API pública).
 *
 * - La clave pública "3" fue desactivada por TheSportsDB; la gratuita vigente
 *   es "123". Se puede cambiar con VITE_THESPORTSDB_KEY.
 * - El plan gratuito admite ~30 consultas por minuto: se hace una consulta
 *   cada 2.2 s y los resultados se guardan en localStorage.
 * - Solo se acepta un resultado si coincide el deporte y el nombre.
 */

export type CrestState =
  | { status: 'found'; url: string }
  | { status: 'missing' }
  | { status: 'pending' }
  | { status: 'idle' }

const API_KEY = (import.meta.env.VITE_THESPORTSDB_KEY ?? '').trim() || '123'
const API_BASE = `https://www.thesportsdb.com/api/v1/json/${encodeURIComponent(API_KEY)}`
const STORAGE_KEY = 'pronosticador-pro:crests:v1'
const FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MISSING_TTL_MS = 7 * 24 * 60 * 60 * 1000
const REQUEST_GAP_MS = 2200
const RATE_LIMIT_BACKOFF_MS = 30_000
const MAX_ATTEMPTS = 3
const REQUEST_TIMEOUT_MS = 8000

const SPORT_NAMES: Partial<Record<Sport, string>> = {
  futbol: 'Soccer',
  baloncesto: 'Basketball',
}

const IDLE: CrestState = { status: 'idle' }
const PENDING: CrestState = { status: 'pending' }
const MISSING: CrestState = { status: 'missing' }

interface StoredCrest {
  url: string | null
  savedAt: number
}

const states = new Map<string, CrestState>()
const listeners = new Set<() => void>()
const queue: { key: string; name: string; sport: Sport; attempts: number }[] = []
let working = false
let stored: Record<string, StoredCrest> | null = null

function emit() {
  for (const listener of listeners) listener()
}

function readStored(): Record<string, StoredCrest> {
  if (stored) return stored
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    stored = parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredCrest>) : {}
  } catch {
    stored = {}
  }
  return stored
}

function persist(key: string, url: string | null) {
  const data = readStored()
  data[key] = { url, savedAt: Date.now() }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    // Sin persistencia si el navegador la bloquea; la caché en memoria sigue.
  }
}

function stateKey(name: string, sport: Sport): string {
  return `${sport}|${crestKey(name)}`
}

/** Versión pequeña de la imagen (TheSportsDB sirve /tiny, /small, /medium). */
function sizedUrl(url: string): string {
  return /thesportsdb\.com/.test(url) && !/\/(tiny|small|medium)$/.test(url)
    ? `${url}/tiny`
    : url
}

function normalize(value: string): string {
  return crestKey(value)
}

function pickTeam(payload: unknown, sport: Sport, names: string[]): string | null {
  if (!payload || typeof payload !== 'object') return null
  const teams = (payload as { teams?: unknown }).teams
  if (!Array.isArray(teams)) return null
  const wanted = new Set(names.map(normalize))

  for (const team of teams) {
    if (!team || typeof team !== 'object') continue
    const record = team as Record<string, unknown>
    if (record.strSport !== SPORT_NAMES[sport]) continue
    const badge = typeof record.strBadge === 'string' ? record.strBadge : null
    if (!badge || !/^https:\/\//.test(badge)) continue
    const aliases = [
      String(record.strTeam ?? ''),
      ...String(record.strTeamAlternate ?? '').split(','),
    ].map(normalize)
    if (aliases.some((alias) => alias && wanted.has(alias))) return badge
  }
  return null
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

/** null = la API no respondió JSON (límite de consultas o caída). */
async function searchTeam(query: string): Promise<unknown | null> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`${API_BASE}/searchteams.php?t=${encodeURIComponent(query)}`, {
      signal: controller.signal,
    })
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
      const names = [...new Set([...crestSearchNames(job.name), job.name])]
      let url: string | null = null
      let limited = false

      for (const query of names) {
        const payload = await searchTeam(query)
        await sleep(REQUEST_GAP_MS)
        if (payload === null) {
          limited = true
          break
        }
        url = pickTeam(payload, job.sport, [job.name, ...names])
        if (url) break
      }

      if (limited && job.attempts + 1 < MAX_ATTEMPTS) {
        queue.push({ ...job, attempts: job.attempts + 1 })
        await sleep(RATE_LIMIT_BACKOFF_MS)
        continue
      }

      // Si se agotaron los intentos por límite, no se guarda: se reintenta en otra visita.
      if (limited) {
        states.set(job.key, MISSING)
      } else {
        states.set(job.key, url ? { status: 'found', url: sizedUrl(url) } : MISSING)
        persist(job.key, url)
      }
      emit()
    }
  } finally {
    working = false
  }
}

function resolveSync(name: string, sport: Sport): CrestState {
  if (!SPORT_NAMES[sport]) return MISSING
  const key = stateKey(name, sport)
  const current = states.get(key)
  if (current) return current

  const known = knownCrest(name)
  if (known) {
    const state: CrestState = { status: 'found', url: sizedUrl(known) }
    states.set(key, state)
    return state
  }

  const saved = readStored()[key]
  if (saved) {
    const age = Date.now() - saved.savedAt
    if (saved.url && age < FOUND_TTL_MS) {
      const state: CrestState = { status: 'found', url: sizedUrl(saved.url) }
      states.set(key, state)
      return state
    }
    if (!saved.url && age < MISSING_TTL_MS) {
      states.set(key, MISSING)
      return MISSING
    }
  }
  return IDLE
}

/** Encola la búsqueda si no hay escudo conocido ni guardado. */
export function requestCrest(name: string, sport: Sport): void {
  const state = resolveSync(name, sport)
  if (state.status !== 'idle') return
  const key = stateKey(name, sport)
  states.set(key, PENDING)
  queue.push({ key, name, sport, attempts: 0 })
  emit()
  void work()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Estado del escudo de un equipo; dispara la búsqueda cuando hace falta. */
export function useCrest(name: string | null, sport: Sport): CrestState {
  const state = useSyncExternalStore(subscribe, () =>
    name ? (states.get(stateKey(name, sport)) ?? resolveSync(name, sport)) : MISSING,
  )

  useEffect(() => {
    if (name) requestCrest(name, sport)
  }, [name, sport])

  return state
}
