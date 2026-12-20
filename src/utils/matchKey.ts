import type { MatchRef } from '../services/matchDetailService'
import { normalizeText } from './format'
import { bogotaDateKey } from './week'

/** Clave única de un partido (deporte, equipos y día en Bogotá). */
export function matchKeyOf(ref: Pick<MatchRef, 'sport' | 'home' | 'away' | 'start'>): string {
  const day = Number.isFinite(Date.parse(ref.start)) ? bogotaDateKey(Date.parse(ref.start)) : ''
  return `${ref.sport}|${normalizeText(ref.home)}|${normalizeText(ref.away)}|${day}`
}
