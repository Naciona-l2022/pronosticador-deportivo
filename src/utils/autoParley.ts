import type { MatchDetail, MatchRef } from '../services/matchDetailService'
import { legsForRef } from '../services/matchDetailService'
import type { ParleyLeg } from '../types'
import { normalizeText } from './format'
import { marketInputFor, realQuotesFor, resolveOption } from './matchMarkets'
import { buildPrediction, type MarketOption } from './matchModel'
import { legResearchFor, pickBestOption, researchFromDetail, type MatchResearch } from './matchResearch'

/**
 * "Armar parley con selección": el usuario marca 2 o más partidos y la app
 * arma una pata por partido sin depender de cuotas externas.
 *
 * - Si el partido tiene cuota real (The Odds API / API-Sports, incluso la
 *   copia guardada, o DraftKings vía ESPN) se usa esa.
 * - Si no (sin clave, 429, sin mercado), la pata lleva cuota ESTIMADA por el
 *   modelo, marcada como "Cuota estimada · editable". Nunca bloquea el armado.
 * - Cada pata trae alternativas (ganador, doble oportunidad, goles, ambos
 *   marcan; en la NBA ganador, hándicap y puntos) para cambiar el mercado.
 */

export { matchKeyOf } from './matchKey'

/** Tarjetas del modelo que se ofrecen como mercado de cada pata (en orden). */
const OPTION_CARDS: Record<MatchRef['sport'], string[]> = {
  futbol: ['ganador', 'doble', 'goles-1.5', 'goles-2.5', 'goles-3.5', 'ambos'],
  baloncesto: ['ganador'],
  tenis: ['ganador'],
}

export interface AutoLegChoices {
  /** Pata propuesta. */
  leg: ParleyLeg
  /** Todas las opciones del partido (incluye la propuesta). */
  options: ParleyLeg[]
}

/** Opción de mercado del partido con la probabilidad del modelo (null en patas reales extra). */
export interface ScoredLeg {
  leg: ParleyLeg
  probability: number | null
}

/** Agrega la ficha de investigación (y su nota) a una pata. */
export function withResearch(leg: ParleyLeg, probability: number | null, research: MatchResearch | null): ParleyLeg {
  if (!research) return leg
  const investigacion = legResearchFor(leg, probability, research)
  const note =
    !leg.esDatoReal && typeof probability === 'number'
      ? `Investigación ${investigacion.fuente} · prob. estimada ${Math.round(probability * 100)}% · cuota estimada editable (no de la API)`
      : leg.note
  return { ...leg, investigacion, note }
}

/**
 * Opciones de mercado de un partido, con cuota real si existe y, si no,
 * estimada por el modelo (con la investigación previa si hay datos). Las
 * patas reales de la app no cubiertas por el modelo (p. ej. córners de
 * API-Sports) se agregan al final.
 */
export function scoredOptionsFor(
  ref: MatchRef,
  selections: ParleyLeg[],
  detail: MatchDetail | null,
  research: MatchResearch | null = null,
): ScoredLeg[] {
  const realLegs = legsForRef(ref, selections)
  const prediction = buildPrediction(marketInputFor(ref, detail, realLegs, research), ref.home, ref.away)
  const quotes = realQuotesFor(ref, detail, realLegs)
  const cards = prediction.groups.flatMap((group) => group.cards)
  const wanted = [...OPTION_CARDS[ref.sport]]
  if (ref.sport === 'baloncesto') {
    // Hándicap y puntos: solo la línea del mercado (la del medio).
    const handicap = cards.filter((card) => card.id.startsWith('handicap-'))
    const points = cards.filter((card) => card.id.startsWith('puntos-'))
    if (handicap.length > 0) wanted.push(handicap[Math.floor(handicap.length / 2)].id)
    if (points.length > 0) wanted.push(points[Math.floor(points.length / 2)].id)
  }
  const options: MarketOption[] = wanted.flatMap((id) => cards.find((card) => card.id === id)?.options ?? [])
  const resolved = options.map((option) => ({
    leg: withResearch(resolveOption(ref, option, quotes).leg, option.probability, research),
    probability: option.probability,
  }))
  const seen = new Set(resolved.map(({ leg }) => leg.id))
  // Las patas reales ya usadas por una opción del modelo conservan su id.
  const extraReal = realLegs
    .filter((leg) => !seen.has(leg.id))
    .map((leg) => ({ leg: withResearch(leg, null, research), probability: null }))
  return [...resolved, ...extraReal]
}

export function legOptionsFor(
  ref: MatchRef,
  selections: ParleyLeg[],
  detail: MatchDetail | null,
  research: MatchResearch | null = null,
): ParleyLeg[] {
  return scoredOptionsFor(ref, selections, detail, research).map(({ leg }) => leg)
}

/**
 * Pata propuesta: el ganador favorito con cuota real si existe; si no, otra
 * cuota real del partido; y si no hay ninguna, el ganador más probable con
 * cuota estimada (fútbol: el favorito; empate nunca como propuesta).
 */
export function defaultLeg(options: ParleyLeg[]): ParleyLeg | null {
  const winners = options.filter((leg) => leg.market === 'Gana' && normalizeText(leg.selection) !== 'empate')
  const byOdds = (a: ParleyLeg, b: ParleyLeg) => a.odds - b.odds
  const realWinner = winners.filter((leg) => leg.esDatoReal).sort(byOdds)[0]
  if (realWinner) return realWinner
  const anyReal = options.filter((leg) => leg.esDatoReal && leg.odds > 1).sort(byOdds)[0]
  if (anyReal) return anyReal
  return winners.filter((leg) => leg.odds > 1).sort(byOdds)[0] ?? options.find((leg) => leg.odds > 1) ?? null
}

/**
 * Pata sugerida por la investigación: sin cuotas reales del partido, el
 * mercado con más respaldo estadístico (Gana, Doble oportunidad, Ambos
 * Marcan, Más/Menos 1.5 o 2.5) en lugar del ganador a ciegas.
 */
export function researchPick(scored: ScoredLeg[], research: MatchResearch | null): ParleyLeg | null {
  if (!research) return null
  const pick = pickBestOption(
    scored
      .filter((item): item is { leg: ParleyLeg; probability: number } => item.probability !== null && item.leg.odds > 1)
      .map(({ leg, probability }) => ({ leg, probability })),
    research,
  )
  return pick?.leg ?? null
}

export function autoLegFor(
  ref: MatchRef,
  selections: ParleyLeg[],
  detail: MatchDetail | null,
  research: MatchResearch | null = null,
): AutoLegChoices | null {
  if (!ref.home.trim() || !ref.away.trim()) return null
  const scored = scoredOptionsFor(ref, selections, detail, research)
  const options = scored.map(({ leg }) => leg)
  const hasReal = options.some((leg) => leg.esDatoReal && leg.odds > 1)
  const leg = (!hasReal ? researchPick(scored, research) : null) ?? defaultLeg(options)
  return leg ? { leg, options } : null
}

export interface AutoTicket {
  legs: ParleyLeg[]
  alternatives: Record<string, ParleyLeg[]>
  /** Partidos con al menos una cuota real (incluida la guardada). */
  realCount: number
  /** Partidos con investigación previa (datos reales de ESPN / API-Sports). */
  researchedCount: number
  /** Partidos que no se pudieron armar (sin equipos u hora). */
  skipped: number
}

/**
 * Arma el ticket con los partidos elegidos. `loadDetail` (ESPN, gratis)
 * aporta cuotas reales de DraftKings y la investigación si responde a
 * tiempo; `loadResearch` puede sumar API-Sports. Nunca bloquea: lo que no
 * llega antes del tiempo límite se omite.
 */
export async function buildAutoTicket(
  refs: MatchRef[],
  selections: ParleyLeg[],
  loadDetail?: (ref: MatchRef) => Promise<MatchDetail | null>,
  timeoutMs = 3500,
  loadResearch?: (ref: MatchRef, detail: MatchDetail | null) => Promise<MatchResearch | null>,
): Promise<AutoTicket> {
  const withTimeout = <T,>(promise: Promise<T | null>) =>
    Promise.race([
      promise.catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ])
  const details = await Promise.all(refs.map((ref) => (loadDetail ? withTimeout(loadDetail(ref)) : Promise.resolve(null))))
  const researches = await Promise.all(
    refs.map((ref, index) =>
      loadResearch
        ? withTimeout(loadResearch(ref, details[index]))
        : Promise.resolve(researchFromDetail(ref.sport, ref.home, ref.away, details[index])),
    ),
  )
  const legs: ParleyLeg[] = []
  const alternatives: Record<string, ParleyLeg[]> = {}
  let realCount = 0
  let researchedCount = 0
  let skipped = 0
  refs.forEach((ref, index) => {
    const choice = autoLegFor(ref, selections, details[index], researches[index])
    if (!choice) {
      skipped += 1
      return
    }
    legs.push(choice.leg)
    alternatives[choice.leg.id] = choice.options
    if (choice.leg.esDatoReal) realCount += 1
    if (choice.leg.investigacion?.real) researchedCount += 1
  })
  return { legs, alternatives, realCount, researchedCount, skipped }
}
