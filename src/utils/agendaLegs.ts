import type { CenterMatch } from '../services/matchCenterService'
import { sameTeam } from '../services/matchCenterService'
import type { ParleyLeg, Sport } from '../types'
import { parseEvent } from './matches'
import type { WindowSelection } from './selectionWindow'
import { addDays, bogotaDateKey } from './week'

/** Duración máxima de un partido: pasado ese tiempo ya no se ofrece. */
const MAX_MATCH_DURATION_MS: Record<Sport, number> = {
  futbol: 2 * 60 * 60 * 1000,
  baloncesto: 2.5 * 60 * 60 * 1000,
  tenis: 3 * 60 * 60 * 1000,
}

/** Margen para reconocer el mismo partido entre la agenda y The Odds API. */
const SAME_MATCH_WINDOW_MS = 18 * 60 * 60 * 1000

/**
 * Cuota estimada de referencia (ganador local / visitante) para un partido de
 * la agenda sin cuota de la API: promedios típicos, nunca una cuota real. Se
 * marca como "Cuota estimada · editable" y el usuario la ajusta en el ticket.
 */
export const AGENDA_ESTIMATED_ODDS: Record<Sport, { home: number; away: number }> = {
  futbol: { home: 2.2, away: 3.2 },
  baloncesto: { home: 1.7, away: 2.1 },
  tenis: { home: 1.85, away: 1.85 },
}

/** Origen visible de un partido de la agenda (ESPN / calendario). */
const AGENDA_SOURCE: Record<CenterMatch['source'], string> = {
  espn: 'ESPN',
  odds_live: 'The Odds API (marcador)',
  odds_agenda: 'The Odds API (agenda)',
  sportsdb: 'TheSportsDB',
}

/** "Agenda ESPN · EFL Cup · sin cuota de la API": origen visible de la pata. */
export function agendaOrigin(match: Pick<CenterMatch, 'source' | 'leagueName'>): string {
  return `Agenda ${AGENDA_SOURCE[match.source] ?? 'ESPN'} · ${match.leagueName} · sin cuota de la API`
}

/**
 * Pata de un partido real de la agenda sin cuota de la API (p. ej. con The
 * Odds API o API-Sports limitados por 429): ganador con cuota ESTIMADA de
 * referencia, editable en el ticket. Nunca se marca como cuota real.
 */
export function agendaManualLeg(match: CenterMatch, side: 'home' | 'away'): ParleyLeg {
  const team = side === 'home' ? match.home : match.away
  return {
    id: `centro-${match.id}-${side}`,
    sport: match.sport,
    competition: match.leagueName,
    event: `${match.home} vs ${match.away}`,
    market: 'Gana',
    line: 'ML',
    selection: team,
    odds: AGENDA_ESTIMATED_ODDS[match.sport][side],
    note: `${agendaOrigin(match)} · cuota estimada editable (referencia, no de la API)`,
    origenAgenda: AGENDA_SOURCE[match.source] ?? 'ESPN',
    investigacion: null,
    inicio: match.start,
    eventoId: match.id.startsWith('odds:') ? match.id.slice(5) : undefined,
    ligaKey: match.leagueKey,
    escudos: {
      local: match.homeBadge ?? undefined,
      visitante: match.awayBadge ?? undefined,
    },
    consenso: null,
    esDatoReal: false,
    fuenteDato: 'Cuota estimada',
    cuotaManual: true,
    cuotaEstimada: true,
  }
}

export function coveredByRealOdds(match: CenterMatch, real: ParleyLeg[]): boolean {
  const start = Date.parse(match.start)
  return real.some((selection) => {
    if (selection.sport !== match.sport || !selection.inicio) return false
    if (Math.abs(Date.parse(selection.inicio) - start) > SAME_MATCH_WINDOW_MS) return false
    const sides = parseEvent(selection.event)
    return Boolean(sides && sameTeam(sides.home, match.home) && sameTeam(sides.away, match.away))
  })
}

/**
 * Partidos de la agenda de HOY o MAÑANA (hora de Colombia) que no han
 * terminado ni tienen cuota real de la API: se ofrecen como selecciones de
 * cuota editable (Gana local / visitante) para que "Armar parley" nunca quede
 * vacío cuando la API de cuotas no responde o no tiene créditos.
 */
export function agendaWindowSelections(
  matches: CenterMatch[],
  real: ParleyLeg[],
  now = Date.now(),
): WindowSelection[] {
  const today = bogotaDateKey(now)
  const tomorrow = addDays(today, 1)
  const seen = new Set<string>()
  const result: WindowSelection[] = []
  for (const match of matches) {
    if (match.status === 'finished' || match.status === 'postponed') continue
    const start = Date.parse(match.start)
    if (!Number.isFinite(start)) continue
    const day = bogotaDateKey(start)
    if (day !== today && day !== tomorrow) continue
    if (start + MAX_MATCH_DURATION_MS[match.sport] <= now) continue
    const key = `${match.sport}|${match.home}|${match.away}|${day}`.toLowerCase()
    if (seen.has(key) || coveredByRealOdds(match, real)) continue
    seen.add(key)
    const started = start <= now
    result.push({ selection: agendaManualLeg(match, 'home'), started }, { selection: agendaManualLeg(match, 'away'), started })
  }
  return result
}
