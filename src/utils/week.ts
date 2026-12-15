/**
 * Fechas de la agenda en hora de Colombia (UTC−5, sin horario de verano).
 * La semana va de lunes a domingo.
 */

const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000
export const DAY_MS = 24 * 60 * 60 * 1000

/** Fecha local de Bogotá como 'YYYY-MM-DD'. */
export function bogotaDateKey(input: Date | number | string): string {
  const time = typeof input === 'number' ? input : new Date(input).getTime()
  return new Date(time + BOGOTA_OFFSET_MS).toISOString().slice(0, 10)
}

/** Instante UTC de la medianoche de Bogotá para una fecha 'YYYY-MM-DD'. */
export function bogotaMidnight(dateKey: string): number {
  return Date.parse(`${dateKey}T00:00:00Z`) - BOGOTA_OFFSET_MS
}

export function addDays(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Lunes de la semana que contiene la fecha. */
export function weekStartKey(dateKey: string): string {
  const weekday = new Date(`${dateKey}T00:00:00Z`).getUTCDay() // 0 = domingo
  return addDays(dateKey, weekday === 0 ? -6 : 1 - weekday)
}

export function weekDays(startKey: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(startKey, index))
}

/** Rango [inicio, fin) en milisegundos UTC de la semana. */
export function weekRange(startKey: string): { start: number; end: number } {
  const start = bogotaMidnight(startKey)
  return { start, end: start + 7 * DAY_MS }
}

const dayLabel = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const longDayLabel = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
const monthDay = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const timeLabel = new Intl.DateTimeFormat('es-CO', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
})

export function formatDayChip(dateKey: string): string {
  return dayLabel.format(new Date(`${dateKey}T12:00:00Z`)).replace('.', '')
}

export function formatLongDay(dateKey: string): string {
  return longDayLabel.format(new Date(`${dateKey}T12:00:00Z`))
}

export function formatWeekLabel(startKey: string): string {
  const end = addDays(startKey, 6)
  return `${monthDay.format(new Date(`${startKey}T12:00:00Z`))} – ${monthDay.format(
    new Date(`${end}T12:00:00Z`),
  )}`
}

export function formatLocalTime(iso: string): string {
  return timeLabel.format(new Date(iso))
}

const legDateFormatter = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
})

/** Fecha y hora de un partido en hora de Colombia: "mar, 15 de dic · 15:00". */
export function formatLegDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const parts = legDateFormatter.formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value.replace(/\.$/, '') ?? ''
  return `${part('weekday')}, ${part('day')} de ${part('month')} · ${part('hour')}:${part('minute')}`
}

/**
 * "Hoy · 13:00", "Mañana · 15:00", "Ayer · 20:00" u, otro día,
 * "mié, 16 de dic · 15:00"
 * (hora de Colombia).
 */
export function formatRelativeKickoff(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return null
  const day = bogotaDateKey(time)
  const today = bogotaDateKey(now)
  const clock = formatLocalTime(iso)
  if (day === today) return `Hoy · ${clock}`
  if (day === addDays(today, 1)) return `Mañana · ${clock}`
  if (day === addDays(today, -1)) return `Ayer · ${clock}`
  return formatLegDateTime(iso)
}
