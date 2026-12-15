import { parleyCreatedAt } from '../services/matchCenterService'
import type { Parley } from '../types'
import { addDays, bogotaDateKey, formatLongDay } from './week'

/** Vista de la lista de parleys según el día de su jornada. */
export type ParleyDayView = 'hoy' | 'proximos' | 'anteriores'

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && DATE_KEY.test(value)
}

/** Días (hora de Colombia) de los partidos del parley, ordenados y sin repetir. */
export function legDayKeys(parley: Parley): string[] {
  const days = new Set<string>()
  for (const leg of parley.legs) {
    const time = leg.inicio ? Date.parse(leg.inicio) : Number.NaN
    if (Number.isFinite(time)) days.add(bogotaDateKey(time))
  }
  return [...days].sort()
}

/** Primer horario de partido del parley (ISO), si hay alguno. */
export function firstKickoff(parley: Parley): string | null {
  let first: { iso: string; time: number } | null = null
  for (const leg of parley.legs) {
    const time = leg.inicio ? Date.parse(leg.inicio) : Number.NaN
    if (Number.isFinite(time) && (!first || time < first.time)) first = { iso: leg.inicio!, time }
  }
  return first?.iso ?? null
}

/**
 * Día de la jornada guardado o, en parleys de versiones anteriores, deducido
 * de sus propios datos (partidos o marca de creación del id). Nunca usa la
 * fecha actual: un parley de ayer no pasa a ser de hoy al recargar.
 */
export function parleyDate(parley: Parley): string | null {
  if (isDateKey(parley.fecha)) return parley.fecha
  const [firstDay] = legDayKeys(parley)
  if (firstDay) return firstDay
  const created = parley.creadoEn ? Date.parse(parley.creadoEn) : (parleyCreatedAt(parley.id) ?? Number.NaN)
  return Number.isFinite(created) ? bogotaDateKey(created) : null
}

/** Fija fecha y creación al crear un parley; respeta las que ya tenga. */
export function stampParleyDate(parley: Parley, now = Date.now()): Parley {
  const creadoEn = parley.creadoEn ?? new Date(parleyCreatedAt(parley.id) ?? now).toISOString()
  const fecha = parleyDate({ ...parley, creadoEn }) ?? bogotaDateKey(now)
  return { ...parley, fecha, creadoEn }
}

/**
 * Hoy: la jornada empezó hoy o sigue hoy (partidos de hoy en adelante).
 * Próximos: todos sus partidos son de días siguientes.
 * Anteriores: su último partido fue antes de hoy, o no tiene fecha conocida.
 */
export function parleyDayView(parley: Parley, todayKey: string): ParleyDayView {
  const days = legDayKeys(parley)
  const stored = parleyDate(parley)
  const first = days[0] ?? stored
  const last = days[days.length - 1] ?? stored
  if (!first || !last) return 'anteriores'
  if (last < todayKey) return 'anteriores'
  if (first > todayKey) return 'proximos'
  return 'hoy'
}

/** "Hoy", "Mañana", "Ayer" o "lunes, 14 de diciembre". */
export function formatParleyDay(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Hoy'
  if (dateKey === addDays(todayKey, 1)) return 'Mañana'
  if (dateKey === addDays(todayKey, -1)) return 'Ayer'
  const label = formatLongDay(dateKey)
  return label.charAt(0).toUpperCase() + label.slice(1)
}
