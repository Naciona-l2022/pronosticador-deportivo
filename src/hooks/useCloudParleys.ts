import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  plainEntry,
  watchCloudParleys,
  writeCloudParleys,
  type CloudChange,
  type CloudParleyEntry,
} from '../services/parleyCloud'
import { parleyCreatedAt } from '../services/matchCenterService'
import type { Parley, ParleyResultRecord } from '../types'
import { ensureParleyDate } from '../utils/parleyDay'

/**
 * Estado visible de la sincronización. Nunca expone errores técnicos: si la
 * nube no responde, los cambios quedan en este dispositivo y se reintentan.
 */
export type CloudSyncState =
  | { kind: 'off' }
  | { kind: 'connecting' }
  | { kind: 'synced'; at: number }
  | { kind: 'pending' }

interface Options {
  uid: string | null
  parleys: Parley[]
  results: Record<string, ParleyResultRecord>
  setParleys: Dispatch<SetStateAction<Parley[]>>
  setResults: Dispatch<SetStateAction<Record<string, ParleyResultRecord>>>
  /** Se llama tras la primera sincronización (para limpiar datos heredados). */
  onFirstSync?: () => void
}

/** Esperas entre reintentos silenciosos (ms). */
const RETRY_DELAYS = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000]

function sortKeyOf(id: string, fallback: number): number {
  return parleyCreatedAt(id) ?? fallback
}

/** Estado local → entradas de la nube (una por parley o resultado suelto). */
export function toEntries(
  parleys: Parley[],
  results: Record<string, ParleyResultRecord>,
): Map<string, CloudParleyEntry> {
  const entries = new Map<string, CloudParleyEntry>()
  parleys.forEach((parley, index) => {
    entries.set(
      parley.id,
      plainEntry({ parley, result: results[parley.id] ?? null, sortKey: sortKeyOf(parley.id, -index) }),
    )
  })
  for (const [id, result] of Object.entries(results)) {
    if (!entries.has(id)) entries.set(id, plainEntry({ parley: null, result, sortKey: sortKeyOf(id, 0) }))
  }
  return entries
}

export function fromEntries(entries: Map<string, CloudParleyEntry>) {
  const sorted = [...entries.entries()].sort((a, b) => b[1].sortKey - a[1].sortKey)
  // Cada parley conserva su fecha; a los de versiones anteriores se les
  // completa con sus propios datos (nunca con la de hoy) y así se guarda.
  const parleys = sorted.flatMap(([, entry]) => (entry.parley ? [ensureParleyDate(entry.parley)] : []))
  const results: Record<string, ParleyResultRecord> = {}
  for (const [id, entry] of sorted) if (entry.result) results[id] = entry.result
  return { parleys, results }
}

const serialize = (entry: CloudParleyEntry) => JSON.stringify(entry)

/** Solo para depurar: un aviso por tipo de error en la consola, nunca en pantalla. */
const warned = new Set<string>()
function warnOnce(scope: string, error: unknown) {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : 'desconocido'
  const key = `${scope}:${code}`
  if (warned.has(key)) return
  warned.add(key)
  console.warn(`[GanaPlay] Sincronización (${scope}) pendiente: ${code}. Se reintentará en silencio.`)
}

/**
 * Sincroniza los parleys y resultados del usuario con Firestore
 * (users/{uid}/parleys), aislados por cuenta:
 * - Al iniciar sesión manda la nube; si está vacía, se migran los datos de
 *   este navegador una sola vez.
 * - Crear, liquidar (manual o automático), corregir o eliminar se sube solo.
 * - Los cambios de otro dispositivo llegan en tiempo real.
 * - Si la red o Firestore fallan, el cambio queda en este dispositivo (nunca se
 *   pierde ni lo pisa una versión vieja de la nube) y se reintenta en silencio.
 * La app se vuelve a montar al cambiar de cuenta (key = uid), así que el
 * estado en memoria de un usuario nunca pasa a otro.
 */
export function useCloudParleys({
  uid,
  parleys,
  results,
  setParleys,
  setResults,
  onFirstSync,
}: Options): CloudSyncState {
  const [state, setState] = useState<CloudSyncState>(uid ? { kind: 'connecting' } : { kind: 'off' })
  const [ready, setReady] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const [listenTick, setListenTick] = useState(0)

  /** Lo que la nube tiene confirmado, por documento (serializado). */
  const known = useRef(new Map<string, string>())
  /** Cambios locales aún sin confirmar (null = eliminar). */
  const dirty = useRef(new Map<string, string | null>())
  /** Lo que está viajando ahora, para no enviarlo dos veces. */
  const inFlight = useRef(new Map<string, string | null>())
  const firstDone = useRef(false)
  const writeAttempt = useRef(0)
  /** Tras un fallo no se reenvía antes de esta hora (evita bucles de reintento). */
  const blockedUntil = useRef(0)
  const listenAttempt = useRef(0)
  const firstSync = useRef(onFirstSync)
  const local = useRef({ parleys, results })
  // Valores actuales para el listener (que no se vuelve a suscribir por ellos).
  useEffect(() => {
    firstSync.current = onFirstSync
    local.current = { parleys, results }
  })

  // Listener en tiempo real; si se cae, se vuelve a conectar solo.
  useEffect(() => {
    if (!uid) return
    let retryTimer: number | undefined
    const unsubscribe = watchCloudParleys(
      uid,
      (entries) => {
        listenAttempt.current = 0
        if (!firstDone.current) {
          firstDone.current = true
          const localEntries = toEntries(local.current.parleys, local.current.results)
          firstSync.current?.()
          if (entries.size === 0 && localEntries.size > 0) {
            // Nube vacía: se migran los datos de este navegador (una vez).
            known.current = new Map()
            setReady(true)
            return
          }
        }
        known.current = new Map([...entries].map(([id, entry]) => [id, serialize(plainEntry(entry))]))
        // Los cambios locales sin confirmar mandan sobre la versión recibida.
        const merged = new Map(entries)
        for (const [id, text] of dirty.current) {
          if (text === null) merged.delete(id)
          else merged.set(id, JSON.parse(text) as CloudParleyEntry)
        }
        const next = fromEntries(merged)
        setParleys(next.parleys)
        setResults(next.results)
        setReady(true)
        setState(dirty.current.size > 0 ? { kind: 'pending' } : { kind: 'synced', at: Date.now() })
      },
      (error) => {
        warnOnce('lectura', error)
        setState((previous) => (previous.kind === 'synced' ? previous : { kind: 'pending' }))
        const delay = RETRY_DELAYS[Math.min(listenAttempt.current, RETRY_DELAYS.length - 1)]
        listenAttempt.current += 1
        retryTimer = window.setTimeout(() => setListenTick((value) => value + 1), delay)
      },
    )
    return () => {
      unsubscribe()
      window.clearTimeout(retryTimer)
    }
  }, [uid, listenTick, setParleys, setResults])

  // Sube lo que cambió localmente respecto de lo confirmado en la nube.
  useEffect(() => {
    if (!uid || !ready) return
    const entries = toEntries(parleys, results)
    const changes: CloudChange[] = []
    const sent = new Map<string, string | null>()
    const queue = (id: string, text: string | null) => {
      dirty.current.set(id, text)
      if (inFlight.current.has(id) && inFlight.current.get(id) === text) return
      sent.set(id, text)
      changes.push({ id, entry: text === null ? null : (JSON.parse(text) as CloudParleyEntry) })
    }
    for (const [id, entry] of entries) {
      const text = serialize(entry)
      if (known.current.get(id) !== text) queue(id, text)
      // Igual a lo confirmado: ya no está pendiente (salvo que siga viajando).
      else if (!inFlight.current.has(id)) dirty.current.delete(id)
    }
    for (const id of known.current.keys()) if (!entries.has(id)) queue(id, null)
    // Eliminaciones locales que la nube aún no conocía: nada que enviar.
    for (const [id, text] of dirty.current) if (text === null && !known.current.has(id)) dirty.current.delete(id)

    // El estado visible se actualiza al confirmar o fallar (no aquí).
    if (changes.length === 0) return
    // En espera tras un fallo: el temporizador de reintento lo enviará.
    if (Date.now() < blockedUntil.current) return
    for (const [id, text] of sent) inFlight.current.set(id, text)

    let retryTimer: number | undefined
    writeCloudParleys(uid, changes)
      .then(() => {
        writeAttempt.current = 0
        blockedUntil.current = 0
        for (const [id, text] of sent) {
          if (inFlight.current.get(id) === text) inFlight.current.delete(id)
          if (text === null) known.current.delete(id)
          else known.current.set(id, text)
          if (dirty.current.get(id) === text) dirty.current.delete(id)
        }
        if (dirty.current.size === 0) setState({ kind: 'synced', at: Date.now() })
      })
      .catch((error: unknown) => {
        // El cambio sigue en este dispositivo y en `dirty`: se reintenta solo.
        warnOnce('escritura', error)
        setState({ kind: 'pending' })
        for (const [id, text] of sent) if (inFlight.current.get(id) === text) inFlight.current.delete(id)
        const delay = RETRY_DELAYS[Math.min(writeAttempt.current, RETRY_DELAYS.length - 1)]
        writeAttempt.current += 1
        blockedUntil.current = Date.now() + delay
        retryTimer = window.setTimeout(() => setRetryTick((value) => value + 1), delay + 50)
      })
    return () => window.clearTimeout(retryTimer)
  }, [uid, ready, parleys, results, retryTick])

  // Al volver la conexión se reintenta de inmediato.
  useEffect(() => {
    if (!uid) return
    const onOnline = () => {
      writeAttempt.current = 0
      blockedUntil.current = 0
      listenAttempt.current = 0
      setRetryTick((value) => value + 1)
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [uid])

  return state
}
