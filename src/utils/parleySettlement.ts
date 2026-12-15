/**
 * Liquidación automática de parleys con resultados finalizados.
 *
 * Reglas (nunca se adivina):
 *  - Una pata solo se evalúa si su partido tiene marcador FINAL confirmado y
 *    el mercado se puede decidir con el marcador (Gana, Gana o Empata, Ambos
 *    Marcan, Goles).
 *  - Esquinas, amarillas y tiros al arco necesitan estadísticas detalladas que
 *    los feeds gratuitos no entregan: esas patas quedan pendientes.
 *  - Una pata fallada → parley Perdido. Todas cumplidas → Ganado. Si no, Pendiente.
 */

import type { ParleyLeg } from '../types'
import { normalizeText } from './format'
import { parseEvent } from './matches'

/** Marcador final confirmado de un partido. */
export interface FinalScore {
  home: string
  away: string
  homeScore: number
  awayScore: number
  /** Fuente legible: "The Odds API" o "TheSportsDB". */
  source: string
}

export type LegOutcome =
  | { status: 'won'; score: FinalScore }
  | { status: 'lost'; score: FinalScore }
  /** Sin resultado final, mercado no evaluable o empate exacto en la línea. */
  | { status: 'pending'; reason: string }

export interface ParleySettlement {
  status: 'ganado' | 'perdido' | 'pendiente'
  detail: string
  legs: { leg: ParleyLeg; outcome: LegOutcome }[]
}

/** Mercados que se pueden decidir solo con el marcador final. */
const SCORE_MARKETS = new Set<ParleyLeg['market']>(['Gana', 'Gana o Empata', 'Ambos Marcan', 'Goles'])

const NAME_NOISE = /\b(fc|cf|sc|ac|afc|ce|cd|ud|sd|rc|rcd|sad|ssc|as|club|de|the|and)\b/g

function teamKey(name: string): string {
  return normalizeText(name)
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(NAME_NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Mismo equipo aunque cambie el formato ("Real Betis" / "Real Betis Balompié"). */
export function sameTeamName(a: string, b: string): boolean {
  const left = teamKey(a)
  const right = teamKey(b)
  if (!left || !right) return false
  if (left === right || left.includes(right) || right.includes(left)) return true
  const words = new Set(right.split(' ').filter((word) => word.length > 3))
  return left.split(' ').some((word) => word.length > 3 && words.has(word))
}

/** Clave estable del partido de una pata, para agrupar consultas. */
export function legMatchKey(leg: ParleyLeg): string | null {
  if (!leg.inicio) return null
  const sides = parseEvent(leg.event)
  if (!sides) return null
  return `${leg.sport}|${teamKey(sides.home)}|${teamKey(sides.away)}|${leg.inicio.slice(0, 10)}`
}

/**
 * true si la pata pertenece a un partido real con hora. Los datos de respaldo
 * no tienen hora ni partido real: nunca se liquidan solos.
 */
export function isSettleableLeg(leg: ParleyLeg): boolean {
  return Boolean(leg.inicio && parseEvent(leg.event))
}

/** Lado de la selección dentro del partido, o null si no es un equipo. */
function selectionSideOf(selection: string, sides: { home: string; away: string }): 'home' | 'away' | null {
  const isHome = sameTeamName(selection, sides.home)
  const isAway = sameTeamName(selection, sides.away)
  if (isHome === isAway) return null
  return isHome ? 'home' : 'away'
}

function scoreFor(team: string, score: FinalScore): number | null {
  const isHome = sameTeamName(team, score.home)
  const isAway = sameTeamName(team, score.away)
  if (isHome === isAway) return null // ambiguo o no coincide
  return isHome ? score.homeScore : score.awayScore
}

function parseLine(line: string): { side: 'over' | 'under'; point: number } | null {
  const match = /^(más|mas|menos)\s+de\s+([\d.,]+)/i.exec(line.trim())
  if (!match) return null
  const point = Number(match[2].replace(',', '.'))
  if (!Number.isFinite(point)) return null
  return { side: /^men/i.test(match[1]) ? 'under' : 'over', point }
}

/** Evalúa una pata contra el marcador final. */
export function evaluateLeg(leg: ParleyLeg, score: FinalScore | null): LegOutcome {
  if (!SCORE_MARKETS.has(leg.market)) {
    return { status: 'pending', reason: `${leg.market}: requiere estadísticas que el feed no entrega` }
  }
  if (!score) return { status: 'pending', reason: 'Sin resultado final confirmado' }

  const sides = parseEvent(leg.event)
  if (!sides) return { status: 'pending', reason: 'Partido sin equipos identificables' }
  const home = scoreFor(sides.home, score)
  const away = scoreFor(sides.away, score)
  if (home === null || away === null) {
    return { status: 'pending', reason: 'El resultado no coincide con los equipos de la pata' }
  }
  const result = (won: boolean): LegOutcome => ({ status: won ? 'won' : 'lost', score })

  switch (leg.market) {
    case 'Gana':
    case 'Gana o Empata': {
      const side = selectionSideOf(leg.selection, sides)
      if (!side) return { status: 'pending', reason: 'Selección sin equipo identificable' }
      const mine = side === 'home' ? home : away
      const other = side === 'home' ? away : home
      // Gana: el empate pierde. Gana o Empata (doble oportunidad): el empate cumple.
      return result(leg.market === 'Gana' ? mine > other : mine >= other)
    }
    case 'Ambos Marcan': {
      const yes = !/^no\b/i.test(normalizeText(leg.line))
      const both = home > 0 && away > 0
      return result(yes ? both : !both)
    }
    case 'Goles': {
      const parsed = parseLine(leg.line)
      if (!parsed) return { status: 'pending', reason: `Línea "${leg.line}" no reconocida` }
      // Total de un equipo si la selección es un equipo; si no, del partido.
      const side = selectionSideOf(leg.selection, sides)
      const total = side === 'home' ? home : side === 'away' ? away : home + away
      if (total === parsed.point) {
        return { status: 'pending', reason: 'Total exacto en la línea (apuesta anulada): revisa manualmente' }
      }
      return result(parsed.side === 'over' ? total > parsed.point : total < parsed.point)
    }
    default:
      return { status: 'pending', reason: 'Mercado no evaluable' }
  }
}

function scoreLabel(score: FinalScore): string {
  return `${score.home} ${score.homeScore}-${score.awayScore} ${score.away}`
}

function legLabel(leg: ParleyLeg): string {
  return `${leg.selection} · ${leg.market}${leg.line && leg.line !== 'ML' ? ` ${leg.line}` : ''}`
}

/**
 * Estado del parley a partir de los marcadores finales disponibles.
 * `scores` se indexa con legMatchKey.
 */
export function evaluateParley(
  legs: ParleyLeg[],
  scores: ReadonlyMap<string, FinalScore>,
): ParleySettlement {
  const evaluated = legs.map((leg) => {
    const key = legMatchKey(leg)
    return { leg, outcome: evaluateLeg(leg, key ? (scores.get(key) ?? null) : null) }
  })

  const failed = evaluated.find((item) => item.outcome.status === 'lost')
  if (failed && failed.outcome.status === 'lost') {
    return {
      status: 'perdido',
      detail: `Falló ${legLabel(failed.leg)} (${scoreLabel(failed.outcome.score)} · ${failed.outcome.score.source})`,
      legs: evaluated,
    }
  }
  if (evaluated.length > 0 && evaluated.every((item) => item.outcome.status === 'won')) {
    const sources = [
      ...new Set(
        evaluated.map((item) => (item.outcome.status === 'won' ? item.outcome.score.source : '')),
      ),
    ].join(' y ')
    return {
      status: 'ganado',
      detail: `${evaluated.length} de ${evaluated.length} patas cumplidas con resultados finales (${sources})`,
      legs: evaluated,
    }
  }
  const pending = evaluated.filter((item) => item.outcome.status === 'pending').length
  return {
    status: 'pendiente',
    detail: `${pending} ${pending === 1 ? 'pata pendiente' : 'patas pendientes'}`,
    legs: evaluated,
  }
}
