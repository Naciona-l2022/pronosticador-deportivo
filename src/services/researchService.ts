import type { ParleyLeg } from '../types'
import { matchKeyOf } from '../utils/matchKey'
import {
  mergeApiSportsResearch,
  partialResearchFromDetail,
  researchFromDetail,
  type ApiSportsResearchPayload,
  type MatchResearch,
} from '../utils/matchResearch'
import { legsForRef, loadMatchDetail, type MatchDetail, type MatchRef } from './matchDetailService'
import { oddsProxyEnabled, oddsProxyGet } from './oddsProxy'

/**
 * Investigación previa de un partido, con caché por partido y jornada:
 *
 * 1. ESPN (gratis, sin cupo): últimos 5 de cada equipo con marcador, tabla y
 *    H2H. Es la fuente principal.
 * 2. API-Sports (/predictions, vía el Worker con caché de 24 h en KV): solo si
 *    ESPN no trae la forma de algún equipo y el partido tiene id de
 *    API-Sports. Durante la pausa por 429 el cliente pide solo la copia
 *    guardada (nunca reintenta en ráfaga).
 *
 * El resultado se guarda en memoria y en localStorage 12 h (6 h si el partido
 * está por empezar) para no repetir consultas al recargar.
 */

const STORAGE_KEY = 'ganaplay-research-v1'
const TTL_MS = 12 * 60 * 60 * 1000
const MAX_STORED = 120

interface StoredEntry {
  at: number
  research: MatchResearch | null
}

const memory = new Map<string, StoredEntry>()
const inFlight = new Map<string, Promise<MatchResearch | null>>()
let storageLoaded = false

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

function loadStorage(): void {
  if (storageLoaded) return
  storageLoaded = true
  const store = storage()
  if (!store) return
  try {
    const raw = store.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Record<string, StoredEntry>) : {}
    const now = Date.now()
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.at === 'number' && now - entry.at < TTL_MS) memory.set(key, entry)
    }
  } catch {
    // Copia dañada: se ignora.
  }
}

function saveStorage(): void {
  const store = storage()
  if (!store) return
  try {
    // Solo investigaciones con datos (las vacías se reintentan más tarde).
    const entries = [...memory.entries()]
      .filter(([, entry]) => entry.research !== null)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_STORED)
    store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Sin espacio o modo privado: queda solo en memoria.
  }
}

/** Investigación guardada (sin consultar nada). */
export function cachedResearch(ref: Pick<MatchRef, 'sport' | 'home' | 'away' | 'start'>): MatchResearch | null | undefined {
  loadStorage()
  const entry = memory.get(matchKeyOf(ref))
  if (!entry) return undefined
  return Date.now() - entry.at < TTL_MS ? entry.research : undefined
}

/** Id de API-Sports del partido (de una pata real de API-Sports), si existe. */
export function apiSportsFixtureId(ref: MatchRef, selections: ParleyLeg[]): string | null {
  for (const leg of legsForRef(ref, selections)) {
    const found = /^apisports-f-(\d+)$/.exec(leg.eventoId ?? '')
    if (found) return found[1]
  }
  return null
}

function isPayload(value: unknown): value is ApiSportsResearchPayload {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<ApiSportsResearchPayload>
  return typeof item.home?.name === 'string' && typeof item.away?.name === 'string' && Array.isArray(item.h2h)
}

async function apiSportsResearch(fixture: string): Promise<ApiSportsResearchPayload | null> {
  if (!oddsProxyEnabled()) return null
  try {
    const { data } = await oddsProxyGet('apisports/research', { fixture })
    return isPayload(data) ? data : null
  } catch {
    // Sin clave, sin cupo, 429 o sin datos: se sigue con ESPN.
    return null
  }
}

export interface LoadResearchOptions {
  /** Selecciones reales (para encontrar el id de API-Sports). */
  selections?: ParleyLeg[]
  /** Ficha de ESPN ya cargada (evita otra consulta). */
  detail?: MatchDetail | null
  /** Carga de la ficha (inyectable en pruebas). */
  loadDetail?: (ref: MatchRef) => Promise<MatchDetail | null>
  /** Consulta a API-Sports (inyectable en pruebas). */
  loadApiSports?: (fixture: string) => Promise<ApiSportsResearchPayload | null>
}

/** Investigación del partido (null si ninguna fuente trae datos suficientes). */
export function loadResearch(ref: MatchRef, options: LoadResearchOptions = {}): Promise<MatchResearch | null> {
  if (ref.sport === 'tenis') return Promise.resolve(null)
  const key = matchKeyOf(ref)
  const cached = cachedResearch(ref)
  if (cached !== undefined) return Promise.resolve(cached)
  const pending = inFlight.get(key)
  if (pending) return pending

  const request = (async () => {
    const detail =
      options.detail !== undefined
        ? options.detail
        : await (options.loadDetail ?? loadMatchDetail)(ref).catch(() => null)
    let research = researchFromDetail(ref.sport, ref.home, ref.away, detail)
    const needsMore = !research || research.home.form.length === 0 || research.away.form.length === 0
    const fixture = ref.sport === 'futbol' && needsMore ? apiSportsFixtureId(ref, options.selections ?? []) : null
    if (fixture) {
      const payload = await (options.loadApiSports ?? apiSportsResearch)(fixture)
      // Lo que ESPN sí trajo (tabla, H2H) se conserva y API-Sports completa el resto.
      const base = research ?? partialResearchFromDetail(ref.sport, ref.home, ref.away, detail)
      if (payload) research = mergeApiSportsResearch(base, payload, ref.sport, ref.home, ref.away) ?? research
    }
    // Sin datos y ESPN con error: no se guarda (se reintenta más tarde).
    if (research || detail?.state === 'ok' || detail?.state === 'sin-espn') {
      memory.set(key, { at: Date.now(), research })
      saveStorage()
    }
    return research
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, request)
  return request
}

/** Solo para pruebas: vacía la caché. */
export function clearResearchCache(): void {
  memory.clear()
  inFlight.clear()
  storageLoaded = true
  storage()?.removeItem(STORAGE_KEY)
}
