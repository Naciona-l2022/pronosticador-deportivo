import { useEffect, useSyncExternalStore } from 'react'
import { cleanClubName, crestKey, crestSearchNames, knownCrest } from '../data/crests'
import type { Sport } from '../types'
import { sportsDbGet } from './sportsDbClient'

/**
 * Búsqueda de escudos reales en TheSportsDB (API pública).
 *
 * - Las consultas pasan por la cola compartida de sportsDbClient (límite del
 *   plan gratuito) y los resultados se guardan en localStorage.
 * - Solo se acepta un resultado si coincide el deporte y el nombre.
 */

export type CrestState =
  | { status: 'found'; url: string }
  | { status: 'missing' }
  | { status: 'pending' }
  | { status: 'idle' }

/*
 * v2: búsqueda con variantes de nombre. Los escudos encontrados en v1 se
 * conservan; los "sin escudo" de v1 se descartan para volver a intentarlo.
 */
const STORAGE_KEY = 'pronosticador-pro:crests:v2'
const LEGACY_STORAGE_KEY = 'pronosticador-pro:crests:v1'
const FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MISSING_TTL_MS = 7 * 24 * 60 * 60 * 1000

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
const searching = new Set<string>()
let stored: Record<string, StoredCrest> | null = null

function emit() {
  for (const listener of listeners) listener()
}

function readStored(): Record<string, StoredCrest> {
  if (stored) return stored
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      stored = parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredCrest>) : {}
    } else {
      const legacy: unknown = JSON.parse(window.localStorage.getItem(LEGACY_STORAGE_KEY) ?? '{}')
      stored = {}
      if (legacy && typeof legacy === 'object') {
        for (const [key, value] of Object.entries(legacy as Record<string, StoredCrest>)) {
          if (value?.url) stored[key] = value
        }
      }
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
      window.localStorage.removeItem(LEGACY_STORAGE_KEY)
    }
  } catch {
    stored = stored ?? {}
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

/** Forma de comparación: sin acentos, signos ni sufijos como "CF" o "FC". */
function comparable(value: string): string {
  return crestKey(cleanClubName(value))
}

function pickTeam(payload: unknown, sport: Sport, names: string[]): string | null {
  if (!payload || typeof payload !== 'object') return null
  const teams = (payload as { teams?: unknown }).teams
  if (!Array.isArray(teams)) return null
  const wanted = new Set(names.flatMap((name) => [crestKey(name), comparable(name)]))

  for (const team of teams) {
    if (!team || typeof team !== 'object') continue
    const record = team as Record<string, unknown>
    if (record.strSport !== SPORT_NAMES[sport]) continue
    const badge = typeof record.strBadge === 'string' ? record.strBadge : null
    if (!badge || !/^https:\/\//.test(badge)) continue
    const aliases = [
      String(record.strTeam ?? ''),
      ...String(record.strTeamAlternate ?? '').split(','),
    ].flatMap((alias) => [crestKey(alias), comparable(alias)])
    if (aliases.some((alias) => alias && wanted.has(alias))) return badge
  }
  return null
}

async function search(key: string, name: string, sport: Sport) {
  // Variantes: alias conocidos, nombre original y nombre sin "CF", "FC"…
  // El escudo hallado se guarda bajo el nombre original del partido.
  const names = crestSearchNames(name)
  let url: string | null = null
  let unavailable = false

  for (const query of names) {
    const payload = await sportsDbGet(`searchteams.php?t=${encodeURIComponent(query)}`)
    if (payload === null) {
      unavailable = true
      break
    }
    url = pickTeam(payload, sport, [name, ...names])
    if (url) break
  }

  // Si la API no respondió, no se guarda: se reintentará en otra visita.
  if (unavailable) {
    states.set(key, MISSING)
  } else {
    states.set(key, url ? { status: 'found', url: sizedUrl(url) } : MISSING)
    persist(key, url)
  }
  searching.delete(key)
  emit()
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
  if (searching.has(key)) return
  searching.add(key)
  states.set(key, PENDING)
  emit()
  void search(key, name, sport)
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
