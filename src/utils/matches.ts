import type { ParleyLeg, Sport } from '../types'
import { normalizeText } from './format'
import { SPORT_ORDER } from './parley'

export interface MatchSides {
  home: string
  away: string
}

/** Un partido o encuentro con todas sus selecciones disponibles. */
export interface MatchGroup {
  key: string
  sport: Sport
  competition: string
  event: string
  sides: MatchSides | null
  /** Hora de inicio real de la API; null en datos de respaldo. */
  inicio: string | null
  /** true si al menos una selección viene en vivo de la API. */
  live: boolean
  selections: ParleyLeg[]
}

export interface LeagueGroup {
  competition: string
  matches: MatchGroup[]
}

const kickoffFormatter = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Bogota',
})

/** "Local vs Visitante" → lados del partido. */
export function parseEvent(event: string): MatchSides | null {
  const parts = event.split(/\s+vs\.?\s+/i)
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) return null
  return { home: parts[0].trim(), away: parts[1].trim() }
}

/** Lado del partido al que apuesta la selección, si es un equipo o jugador. */
export function selectionSide(leg: Pick<ParleyLeg, 'event' | 'selection'>): string | null {
  const sides = parseEvent(leg.event)
  if (!sides) return null
  const selection = normalizeText(leg.selection)
  if (normalizeText(sides.home) === selection) return sides.home
  if (normalizeText(sides.away) === selection) return sides.away
  return null
}

/** Hora local de Colombia, o null si la fuente no entregó horario. */
export function formatKickoff(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : kickoffFormatter.format(date)
}

/** Agrupa selecciones por deporte → liga → partido. */
export function groupMatches(selections: ParleyLeg[]): Record<Sport, LeagueGroup[]> {
  const matches = new Map<string, MatchGroup>()

  for (const selection of selections) {
    const key = `${selection.sport}|${normalizeText(selection.competition)}|${normalizeText(
      selection.event,
    )}`
    const current = matches.get(key)
    if (current) {
      current.selections.push(selection)
      current.live ||= selection.esDatoReal
      current.inicio ??= selection.inicio ?? null
      continue
    }
    matches.set(key, {
      key,
      sport: selection.sport,
      competition: selection.competition,
      event: selection.event,
      sides: parseEvent(selection.event),
      inicio: selection.inicio ?? null,
      live: selection.esDatoReal,
      selections: [selection],
    })
  }

  const result = Object.fromEntries(
    SPORT_ORDER.map((sport) => [sport, [] as LeagueGroup[]]),
  ) as Record<Sport, LeagueGroup[]>

  for (const match of matches.values()) {
    // Las selecciones en vivo primero dentro del partido.
    match.selections.sort((left, right) => Number(right.esDatoReal) - Number(left.esDatoReal))
    const leagues = result[match.sport]
    let league = leagues.find((item) => item.competition === match.competition)
    if (!league) {
      league = { competition: match.competition, matches: [] }
      leagues.push(league)
    }
    league.matches.push(match)
  }

  for (const sport of SPORT_ORDER) {
    for (const league of result[sport]) {
      // Con horario: por hora. Sin horario (respaldo): al final, en orden original.
      league.matches.sort((left, right) => {
        if (left.inicio && right.inicio) return Date.parse(left.inicio) - Date.parse(right.inicio)
        if (left.inicio) return -1
        if (right.inicio) return 1
        return 0
      })
    }
    // Ligas con datos en vivo primero.
    result[sport].sort(
      (left, right) =>
        Number(right.matches.some((match) => match.live)) -
        Number(left.matches.some((match) => match.live)),
    )
  }

  return result
}
