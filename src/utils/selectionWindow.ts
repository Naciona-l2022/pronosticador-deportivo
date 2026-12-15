import type { ParleyLeg, Sport } from '../types'
import { addDays, bogotaDateKey } from './week'

/**
 * Duración máxima razonable de un partido: pasado ese tiempo desde el inicio
 * se considera terminado y deja de ofrecerse para armar parleys.
 */
const MAX_MATCH_DURATION_MS: Record<Sport, number> = {
  futbol: 2 * 60 * 60 * 1000,
  baloncesto: 2.5 * 60 * 60 * 1000,
  tenis: 3 * 60 * 60 * 1000,
}

export interface WindowSelection {
  selection: ParleyLeg
  /** true si el partido ya empezó (pero aún no termina). */
  started: boolean
}

/**
 * Selecciones para "Armar parley": solo partidos reales (cuota de la API y
 * hora de inicio conocida) que se juegan HOY o MAÑANA en hora de Colombia y
 * que aún no han terminado. Los datos de respaldo sin fecha nunca entran.
 * Ordenadas por hora de inicio.
 */
export function upcomingWindowSelections(selections: ParleyLeg[], now = Date.now()): WindowSelection[] {
  const today = bogotaDateKey(now)
  const tomorrow = addDays(today, 1)
  const result: WindowSelection[] = []
  for (const selection of selections) {
    if (!selection.esDatoReal || selection.cuotaManual || !selection.inicio) continue
    const start = Date.parse(selection.inicio)
    if (Number.isNaN(start)) continue
    const day = bogotaDateKey(start)
    if (day !== today && day !== tomorrow) continue
    if (start + MAX_MATCH_DURATION_MS[selection.sport] <= now) continue
    result.push({ selection, started: start <= now })
  }
  return result.sort(
    (a, b) =>
      Date.parse(a.selection.inicio as string) - Date.parse(b.selection.inicio as string) ||
      a.selection.event.localeCompare(b.selection.event),
  )
}
