import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore'
import type { Parley, ParleyResultRecord } from '../types'
import { firebaseServices } from './firebase'

/**
 * Documento users/{uid}/parleys/{parleyId}: el parley y su resultado.
 * `parley` es null para resultados de parleys que ya no existen en la lista
 * (p. ej. los de ejemplo de versiones anteriores): cuentan en el rendimiento.
 */
export interface CloudParleyEntry {
  parley: Parley | null
  result: ParleyResultRecord | null
  /** Orden estable (más reciente primero). */
  sortKey: number
}

/** Cambios a escribir: entrada nueva/actualizada, o null para borrarla. */
export type CloudChange = { id: string; entry: CloudParleyEntry | null }

const MAX_BATCH = 400

function services() {
  const ready = firebaseServices()
  if (!ready) throw new Error('Firebase no está configurado.')
  return ready
}

/**
 * Firestore no acepta `undefined`: se normaliza con JSON (también sirve para
 * comparar entradas sin falsos cambios).
 */
export function plainEntry(entry: CloudParleyEntry): CloudParleyEntry {
  return JSON.parse(JSON.stringify(entry)) as CloudParleyEntry
}

function toEntry(data: DocumentData): CloudParleyEntry {
  return {
    parley: data.parley && typeof data.parley === 'object' ? (data.parley as Parley) : null,
    result: data.result && typeof data.result === 'object' ? (data.result as ParleyResultRecord) : null,
    sortKey: typeof data.sortKey === 'number' ? data.sortKey : 0,
  }
}

/** Parleys del usuario en tiempo real (mismo dato en celular y PC). */
export function watchCloudParleys(
  uid: string,
  onData: (entries: Map<string, CloudParleyEntry>) => void,
  onError: (error: Error) => void,
): () => void {
  return onSnapshot(
    collection(services().db, 'users', uid, 'parleys'),
    (snapshot) => {
      const entries = new Map<string, CloudParleyEntry>()
      for (const item of snapshot.docs) entries.set(item.id, toEntry(item.data()))
      onData(entries)
    },
    onError,
  )
}

/** Escribe los cambios en lotes (máximo 500 operaciones por lote). */
export async function writeCloudParleys(uid: string, changes: CloudChange[]): Promise<void> {
  const { db } = services()
  for (let index = 0; index < changes.length; index += MAX_BATCH) {
    const batch = writeBatch(db)
    for (const { id, entry } of changes.slice(index, index + MAX_BATCH)) {
      const ref = doc(db, 'users', uid, 'parleys', id)
      if (entry) batch.set(ref, { ...plainEntry(entry), updatedAt: serverTimestamp() })
      else batch.delete(ref)
    }
    await batch.commit()
  }
}
