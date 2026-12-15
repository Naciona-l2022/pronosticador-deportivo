import { parleyCreatedAt } from '../services/matchCenterService'
import type { Parley } from '../types'
import { addDays, bogotaDateKey, bogotaMidnight, formatLocalTime, formatLongDay } from './week'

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
 * Completa la fecha de un parley que no la tenga guardada (versiones
 * anteriores), deducida solo de sus propios datos: partidos, creación o id.
 * Nunca usa la fecha actual ni cambia una fecha ya guardada. Si no hay nada
 * que completar devuelve el mismo objeto.
 */
export function ensureParleyDate(parley: Parley): Parley {
  if (isDateKey(parley.fecha)) return parley
  const fecha = parleyDate(parley)
  return fecha ? { ...parley, fecha } : parley
}

/** Día fijo del parley o 'sin-fecha' cuando no se puede saber. */
export const NO_DATE_KEY = 'sin-fecha'

export function parleyDayKey(parley: Parley): string {
  return parleyDate(parley) ?? NO_DATE_KEY
}

/**
 * Pestaña según la fecha propia del parley (hora de Colombia), y solo por
 * ella: antes de hoy → Días anteriores; hoy → Hoy; después → Próximos días.
 * Un parley de un día anterior nunca vuelve a "Hoy" aunque alguna de sus
 * patas se juegue hoy. Sin fecha conocida va a Días anteriores.
 */
export function parleyDayView(parley: Parley, todayKey: string): ParleyDayView {
  const day = parleyDate(parley)
  if (!day || day < todayKey) return 'anteriores'
  if (day > todayKey) return 'proximos'
  return 'hoy'
}

/** Parleys de exactamente ese día (o 'sin-fecha'). */
export function parleysOfDay(parleys: Parley[], dayKey: string): Parley[] {
  return parleys.filter((parley) => parleyDayKey(parley) === dayKey)
}

const shortDayFormatter = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'America/Bogota',
})

/** "Lun 14 dic" para una fecha 'YYYY-MM-DD' (hora de Colombia). */
export function formatShortDay(dateKey: string): string {
  const parts = shortDayFormatter.formatToParts(bogotaMidnight(dateKey) + 12 * 3_600_000)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value.replace(/\.$/, '') ?? ''
  const weekday = part('weekday')
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${part('day')} ${part('month')}`
}

/**
 * Jornada del parley con su fecha real: "Hoy · 20:11" solo si es de hoy; si
 * no, "Lun 14 dic · 20:11". La hora es la de su primer partido de ese día o,
 * sin partidos con hora ese día, la de creación. Nunca usa la fecha actual.
 */
export function parleyJornadaLabel(parley: Parley, todayKey: string): string | null {
  const day = parleyDate(parley)
  if (!day) return null
  const times = parley.legs
    .map((leg) => leg.inicio ?? '')
    .filter((iso) => Number.isFinite(Date.parse(iso)) && bogotaDateKey(iso) === day)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
  const createdMs = parley.creadoEn ? Date.parse(parley.creadoEn) : (parleyCreatedAt(parley.id) ?? Number.NaN)
  const created = Number.isFinite(createdMs) && bogotaDateKey(createdMs) === day ? new Date(createdMs).toISOString() : null
  const time = times[0] ?? created
  const dayLabel = day === todayKey ? 'Hoy' : formatShortDay(day)
  return time ? `${dayLabel} · ${formatLocalTime(time)}` : dayLabel
}

/** "Hoy", "Mañana", "Ayer" o "lunes, 14 de diciembre". */
export function formatParleyDay(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Hoy'
  if (dateKey === addDays(todayKey, 1)) return 'Mañana'
  if (dateKey === addDays(todayKey, -1)) return 'Ayer'
  const label = formatLongDay(dateKey)
  return label.charAt(0).toUpperCase() + label.slice(1)
}
