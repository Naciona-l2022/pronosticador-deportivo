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

/** `score` null = marcada a mano sin marcador confirmado. */
export type LegOutcome =
  | { status: 'won'; score: FinalScore | null; manual?: boolean }
  | { status: 'lost'; score: FinalScore | null; manual?: boolean }
  /** Nula / push: línea exacta (total o hándicap) o marcada a mano. Cuota 1.00. */
  | { status: 'push'; score: FinalScore | null; manual?: boolean; reason: string }
  /** Sin resultado final o mercado no evaluable. */
  | { status: 'pending'; reason: string }

export interface ParleySettlement {
  status: 'ganado' | 'perdido' | 'pendiente'
  detail: string
  legs: { leg: ParleyLeg; outcome: LegOutcome }[]
  /** Patas nulas (push): se pagan con cuota 1.00. */
  voided: string[]
}

/** Mercados que se pueden decidir solo con el marcador final. */
/** Mercados que se liquidan solo con el marcador final. */
export const SCORE_MARKETS = new Set<ParleyLeg['market']>([
  'Gana',
  'Gana o Empata',
  'Ambos Marcan',
  'Goles',
  'Sin empate',
  'Marcador exacto',
  'Puntos totales',
  'Hándicap',
])

const NAME_NOISE = /\b(fc|cf|sc|ac|afc|ce|cd|ud|sd|rc|rcd|sad|ssc|as|club|de|del|the|and)\b/g

/** Abreviaturas frecuentes en los feeds → forma completa. */
const ABBREVIATIONS: [RegExp, string][] = [
  [/\bman utd\b/g, 'manchester united'],
  [/\bman\b/g, 'manchester'],
  [/\butd\b/g, 'united'],
  [/\bny\b/g, 'new york'],
  [/\bla\b(?= (lakers|clippers|galaxy|fc))/g, 'los angeles'],
  [/\bgs\b/g, 'golden state'],
  [/\bokc\b/g, 'oklahoma city'],
  [/\bsa\b(?= spurs)/g, 'san antonio'],
  [/\bst\b/g, 'saint'],
  [/\bpsg\b/g, 'paris saint germain'],
  [/\bparis sg\b/g, 'paris saint germain'],
  [/\bwolves\b/g, 'wolverhampton wanderers'],
  [/\bspurs\b(?! )/g, 'tottenham hotspur'],
  [/\bnott m\b|\bnottm\b/g, 'nottingham'],
  [/\binter\b(?! miami)/g, 'internazionale'],
  [/\binter milan\b/g, 'internazionale'],
]

/** Palabras que comparten muchos equipos: no sirven por sí solas para emparejar. */
const GENERIC_WORDS = new Set([
  'united', 'city', 'real', 'sporting', 'athletic', 'atletico', 'club', 'deportivo', 'racing',
  'union', 'olympique', 'borussia', 'inter', 'saint', 'santa', 'san', 'new', 'york', 'los', 'angeles',
  'state', 'town', 'county', 'rovers', 'wanderers', 'albion', 'hotspur', 'fc',
])

function teamKey(name: string): string {
  let value = normalizeText(name).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  for (const [pattern, replacement] of ABBREVIATIONS) value = value.replace(pattern, replacement)
  return value.replace(NAME_NOISE, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Parecido entre dos nombres de equipo (0 a 1), normalizando tildes, sufijos
 * ("FC", "CF"), abreviaturas ("NY", "Man Utd") y apodos ("Knicks").
 */
export function teamSimilarity(a: string, b: string): number {
  const left = teamKey(a)
  const right = teamKey(b)
  if (!left || !right) return 0
  if (left === right) return 1
  const leftWords = left.split(' ')
  const rightWords = right.split(' ')
  const distinctive = (words: string[]) => words.filter((word) => word.length > 2 && !GENERIC_WORDS.has(word))
  const leftKey = distinctive(leftWords)
  const rightKey = new Set(distinctive(rightWords))
  const shared = leftKey.filter((word) => rightKey.has(word)).length
  // "Manchester City" ≠ "Manchester United": cada uno conserva una palabra
  // genérica propia que el otro no tiene.
  const leftGeneric = leftWords.filter((word) => GENERIC_WORDS.has(word) && !rightWords.includes(word))
  const rightGeneric = rightWords.filter((word) => GENERIC_WORDS.has(word) && !leftWords.includes(word))
  if (leftGeneric.length > 0 && rightGeneric.length > 0) return 0
  // "Houston Rockets" ⊂ "Houston Rockets Basketball" o apodo compartido ("knicks").
  if ((` ${left} `.includes(` ${right} `) || ` ${right} `.includes(` ${left} `)) && shared > 0) return 0.9
  if (shared === 0) return 0
  return 0.5 + 0.4 * (shared / Math.max(leftKey.length, rightKey.size, 1))
}

/** Mismo equipo aunque cambie el formato ("Real Betis" / "Real Betis Balompié"). */
export function sameTeamName(a: string, b: string): boolean {
  return teamSimilarity(a, b) >= 0.5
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
  const home = teamSimilarity(selection, sides.home)
  const away = teamSimilarity(selection, sides.away)
  // Gana el lado más parecido; empate o ninguno parecido → no se adivina.
  if (Math.max(home, away) < 0.5 || home === away) return null
  return home > away ? 'home' : 'away'
}

/**
 * Marcador en el orden del partido de la pata. Prueba local/visitante directo
 * e invertido y se queda con la orientación cuyos nombres coinciden mejor.
 */
export function alignScore(
  sides: { home: string; away: string },
  score: Pick<FinalScore, 'home' | 'away' | 'homeScore' | 'awayScore'>,
): { home: number; away: number } | null {
  const direct = teamSimilarity(sides.home, score.home) + teamSimilarity(sides.away, score.away)
  const swapped = teamSimilarity(sides.home, score.away) + teamSimilarity(sides.away, score.home)
  const best = Math.max(direct, swapped)
  if (best < 1 || direct === swapped) return null
  return direct > swapped
    ? { home: score.homeScore, away: score.awayScore }
    : { home: score.awayScore, away: score.homeScore }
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
  const aligned = alignScore(sides, score)
  if (!aligned) {
    return { status: 'pending', reason: 'El resultado no coincide con los equipos de la pata' }
  }
  const { home, away } = aligned
  const result = (won: boolean): LegOutcome => ({ status: won ? 'won' : 'lost', score })

  switch (leg.market) {
    case 'Gana':
    case 'Gana o Empata': {
      // 1X2: "Empate" gana solo con marcador igualado.
      if (leg.market === 'Gana' && /^empate$/.test(normalizeText(leg.selection))) return result(home === away)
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
    case 'Sin empate':
      return result(home !== away)
    case 'Marcador exacto': {
      const exact = /^(\d+)\s*-\s*(\d+)$/.exec(leg.selection.trim())
      if (!exact) return { status: 'pending', reason: `Marcador "${leg.selection}" no reconocido` }
      return result(Number(exact[1]) === home && Number(exact[2]) === away)
    }
    case 'Hándicap': {
      const side = selectionSideOf(leg.selection, sides)
      const handicap = Number(leg.line.replace(',', '.'))
      if (!side || !Number.isFinite(handicap)) return { status: 'pending', reason: 'Hándicap sin equipo o línea reconocible' }
      const margin = (side === 'home' ? home - away : away - home) + handicap
      if (margin === 0) return { status: 'push', score, reason: 'Hándicap exacto: pata nula (push, cuota 1.00)' }
      return result(margin > 0)
    }
    case 'Puntos totales':
    case 'Goles': {
      const parsed = parseLine(leg.line)
      if (!parsed) return { status: 'pending', reason: `Línea "${leg.line}" no reconocida` }
      // Total de un equipo si la selección es un equipo; si no, del partido.
      const side = selectionSideOf(leg.selection, sides)
      const total = side === 'home' ? home : side === 'away' ? away : home + away
      if (total === parsed.point) {
        return { status: 'push', score, reason: 'Total exacto en la línea: pata nula (push, cuota 1.00)' }
      }
      return result(parsed.side === 'over' ? total > parsed.point : total < parsed.point)
    }
    default:
      return { status: 'pending', reason: 'Mercado no evaluable' }
  }
}

function scoreLabel(score: FinalScore | null): string {
  return score ? `${score.home} ${score.homeScore}-${score.awayScore} ${score.away} · ${score.source}` : 'marcada a mano'
}

function legLabel(leg: ParleyLeg): string {
  return `${leg.selection} · ${leg.market}${leg.line && leg.line !== 'ML' ? ` ${leg.line}` : ''}`
}

/**
 * Resultado de una pata: la marca manual (si existe) manda; si no, el
 * marcador final confirmado.
 */
export function legOutcome(leg: ParleyLeg, score: FinalScore | null): LegOutcome {
  const auto = evaluateLeg(leg, score)
  const known = auto.status === 'pending' ? null : auto.score
  switch (leg.estadoManual) {
    case 'ganada':
      return { status: 'won', score: known, manual: true }
    case 'perdida':
      return { status: 'lost', score: known, manual: true }
    case 'nula':
      return { status: 'push', score: known, manual: true, reason: 'Pata nula marcada a mano (cuota 1.00)' }
    default:
      return auto
  }
}

/** Patas con la cuota que paga cada una tras liquidar (nula = 1.00). */
export function settledLegs(legs: ParleyLeg[], settlement: Pick<ParleySettlement, 'voided'>): ParleyLeg[] {
  const voided = new Set(settlement.voided)
  return legs.map((leg) => (voided.has(leg.id) ? { ...leg, odds: 1 } : leg))
}

/**
 * Estado del parley a partir de los marcadores finales disponibles y de las
 * marcas manuales. `scores` se indexa con legMatchKey. Una pata perdida →
 * Perdido; todas ganadas o nulas (al menos una ganada) → Ganado, pagando las
 * nulas a 1.00; si no, Pendiente.
 */
export function evaluateParley(
  legs: ParleyLeg[],
  scores: ReadonlyMap<string, FinalScore>,
): ParleySettlement {
  const evaluated = legs.map((leg) => {
    const key = legMatchKey(leg)
    return { leg, outcome: legOutcome(leg, key ? (scores.get(key) ?? null) : null) }
  })
  const voided = evaluated.filter((item) => item.outcome.status === 'push').map((item) => item.leg.id)
  const manual = evaluated.some((item) => item.outcome.status !== 'pending' && item.outcome.manual)
  const manualNote = manual ? ' · con patas marcadas a mano' : ''

  const failed = evaluated.find((item) => item.outcome.status === 'lost')
  if (failed && failed.outcome.status === 'lost') {
    return {
      status: 'perdido',
      detail: `Falló ${legLabel(failed.leg)} (${scoreLabel(failed.outcome.score)})${manualNote}`,
      legs: evaluated,
      voided,
    }
  }
  const won = evaluated.filter((item) => item.outcome.status === 'won').length
  if (won > 0 && won + voided.length === evaluated.length) {
    const sources = [
      ...new Set(
        evaluated.flatMap((item) =>
          (item.outcome.status === 'won' || item.outcome.status === 'push') && item.outcome.score
            ? [item.outcome.score.source]
            : [],
        ),
      ),
    ].join(' y ')
    const pushes = voided.length > 0 ? ` y ${voided.length} ${voided.length === 1 ? 'nula' : 'nulas'} (cuota 1.00)` : ''
    return {
      status: 'ganado',
      detail: `${won} de ${evaluated.length} patas cumplidas${pushes}${sources ? ` con resultados finales (${sources})` : ''}${manualNote}`,
      legs: evaluated,
      voided,
    }
  }
  const pending = evaluated.filter((item) => item.outcome.status === 'pending').length
  return {
    status: 'pendiente',
    detail:
      pending === 0
        ? 'Todas las patas quedaron nulas: marca el parley a mano'
        : `${pending} ${pending === 1 ? 'pata pendiente' : 'patas pendientes'}`,
    legs: evaluated,
    voided,
  }
}
