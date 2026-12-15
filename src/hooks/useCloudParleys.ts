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

export type CloudSyncState =
  | { kind: 'off' }
  | { kind: 'connecting' }
  | { kind: 'synced'; at: number; migrated: number }
  | { kind: 'error'; message: string }

interface Options {
  uid: string | null
  parleys: Parley[]
  results: Record<string, ParleyResultRecord>
  setParleys: Dispatch<SetStateAction<Parley[]>>
  setResults: Dispatch<SetStateAction<Record<string, ParleyResultRecord>>>
  /** Se llama tras la primera sincronización (para limpiar datos heredados). */
  onFirstSync?: () => void
}

function sortKeyOf(id: string, fallback: number): number {
  return parleyCreatedAt(id) ?? fallback
}

/** Estado local → entradas de la nube (una por parley o resultado suelto). */
export function toEntries(parleys: Parley[], results: Record<string, ParleyResultRecord>): Map<string, CloudParleyEntry> {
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
  const parleys = sorted.flatMap(([, entry]) => (entry.parley ? [entry.parley] : []))
  const results: Record<string, ParleyResultRecord> = {}
  for (const [id, entry] of sorted) if (entry.result) results[id] = entry.result
  return { parleys, results }
}

const serialize = (entry: CloudParleyEntry) => JSON.stringify(entry)

/**
 * Sincroniza parleys y resultados del usuario con Firestore
 * (users/{uid}/parleys). La nube manda: al iniciar sesión se cargan sus datos;
 * si la colección está vacía, se migran los de este navegador. Cada cambio
 * local (nuevo parley, resultado manual o automático) se sube solo, y los
 * cambios de otro dispositivo llegan en tiempo real.
 */
export function useCloudParleys({ uid, parleys, results, setParleys, setResults, onFirstSync }: Options): CloudSyncState {
  const [state, setState] = useState<CloudSyncState>(uid ? { kind: 'connecting' } : { kind: 'off' })
  const [ready, setReady] = useState(false)
  /** Última versión conocida de cada documento en la nube (serializada). */
  const cloud = useRef(new Map<string, string>())
  const firstSync = useRef(onFirstSync)
  const local = useRef({ parleys, results })
  // Valores actuales para el listener (que no se vuelve a suscribir por ellos).
  useEffect(() => {
    firstSync.current = onFirstSync
    local.current = { parleys, results }
  })

  useEffect(() => {
    if (!uid) return
    // La app se vuelve a montar al cambiar de cuenta (key = uid): el estado
    // inicial ya es "connecting" y ready = false.
    let first = true
    return watchCloudParleys(
      uid,
      (entries) => {
        if (first) {
          first = false
          const localEntries = toEntries(local.current.parleys, local.current.results)
          if (entries.size === 0 && localEntries.size > 0) {
            // Nube vacía: se migran los datos de este navegador.
            cloud.current = new Map()
            setReady(true)
            setState({ kind: 'connecting' })
            firstSync.current?.()
            return
          }
          firstSync.current?.()
        }
        cloud.current = new Map([...entries].map(([id, entry]) => [id, serialize(plainEntry(entry))]))
        const next = fromEntries(entries)
        setParleys(next.parleys)
        setResults(next.results)
        setReady(true)
        setState((previous) => ({
          kind: 'synced',
          at: Date.now(),
          migrated: previous.kind === 'synced' ? previous.migrated : 0,
        }))
      },
      (error) =>
        setState({
          kind: 'error',
          message:
            'code' in error && error.code === 'permission-denied'
              ? 'Firestore rechazó la sincronización (revisa las reglas publicadas).'
              : 'Sin conexión con la nube: los cambios se guardan en este dispositivo.',
        }),
    )
  }, [uid, setParleys, setResults])

  // Sube lo que cambió localmente respecto de la última versión de la nube.
  useEffect(() => {
    if (!uid || !ready) return
    const entries = toEntries(parleys, results)
    const changes: CloudChange[] = []
    for (const [id, entry] of entries) {
      const text = serialize(entry)
      if (cloud.current.get(id) !== text) {
        changes.push({ id, entry })
        cloud.current.set(id, text)
      }
    }
    for (const id of [...cloud.current.keys()]) {
      if (!entries.has(id)) {
        changes.push({ id, entry: null })
        cloud.current.delete(id)
      }
    }
    if (changes.length === 0) return
    const migrating = state.kind === 'connecting'
    writeCloudParleys(uid, changes)
      .then(() =>
        setState({ kind: 'synced', at: Date.now(), migrated: migrating ? changes.length : 0 }),
      )
      .catch(() => {
        // Se olvida lo enviado para reintentarlo en el próximo cambio.
        for (const change of changes) cloud.current.delete(change.id)
        setState({ kind: 'error', message: 'No se pudo guardar en la nube: se reintentará.' })
      })
    // `state` solo se lee para saber si es la migración inicial.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, ready, parleys, results])

  return state
}
