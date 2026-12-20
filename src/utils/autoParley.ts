import type { MatchDetail, MatchRef } from '../services/matchDetailService'
import { legsForRef } from '../services/matchDetailService'
import type { ParleyLeg } from '../types'
import { normalizeText } from './format'
import { marketInputFor, realQuotesFor, resolveOption } from './matchMarkets'
import { buildPrediction, type MarketOption } from './matchModel'
import { buildFreeLeg, type FreeMarketPick } from './freeMarket'
import {
  legResearchFor,
  pickBestOption,
  researchFromDetail,
  tightMatchReason,
  TIGHT_REASON_TEXT,
  type MatchOutcome,
  type MatchResearch,
  type TightReason,
} from './matchResearch'
import { sameTeamName } from './parleySettlement'

/**
 * "Armar parley con selección": el usuario marca 2 o más partidos y la app
 * arma una pata por partido sin depender de cuotas externas.
 *
 * - Si el partido tiene cuota real (The Odds API / API-Sports, incluso la
 *   copia guardada, o DraftKings vía ESPN) se usa esa.
 * - Si no (sin clave, 429, sin mercado), la pata lleva cuota ESTIMADA por el
 *   modelo, marcada como "Cuota estimada · editable". Nunca bloquea el armado.
 * - En un cruce parejo (ningún lado llega al 55%, empates frecuentes o
 *   rachas irregulares) no se fuerza "Gana ML": doble oportunidad, ambos
 *   marcan o goles.
 * - Cada pata trae alternativas (ganador, doble oportunidad, goles, ambos
 *   marcan, córners, amarillas, tiro al arco, atajadas; en la NBA ganador,
 *   hándicap y puntos) para cambiar el mercado.
 */

export { matchKeyOf } from './matchKey'

/** Tarjetas del modelo que se ofrecen como mercado de cada pata (en orden). */
const OPTION_CARDS: Record<MatchRef['sport'], string[]> = {
  futbol: ['ganador', 'doble', 'goles-1.5', 'goles-2.5', 'goles-3.5', 'ambos', 'corners-10.5'],
  baloncesto: ['ganador'],
  tenis: ['ganador'],
}

/**
 * Mercados editables de fútbol sin modelo propio (Amarillas, Tiro al Arco de
 * Jugador, Atajadas del Arquero): cuota real si la API la trae; si no, la
 * cuota estimada de referencia de «Mercado libre», marcada como editable.
 */
const EDITABLE_PICKS: FreeMarketPick[] = [
  { market: 'Amarillas', target: 'partido', line: 'Más de 4.5' },
  { market: 'Amarillas', target: 'partido', line: 'Menos de 4.5' },
  { market: 'Tiro al Arco de Jugador', target: 'home', line: '1+ tiros al arco' },
  { market: 'Tiro al Arco de Jugador', target: 'away', line: '1+ tiros al arco' },
  { market: 'Atajadas del Arquero', target: 'home', line: '3+ atajadas' },
  { market: 'Atajadas del Arquero', target: 'away', line: '3+ atajadas' },
]

export interface AutoLegChoices {
  /** Pata propuesta. */
  leg: ParleyLeg
  /** Todas las opciones del partido (incluye la propuesta). */
  options: ParleyLeg[]
  /** Por qué el cruce se trató como parejo (no se forzó "Gana ML"), si aplica. */
  tight: TightReason
}

/** Opción de mercado del partido con la probabilidad del modelo (null en patas reales extra y editables). */
export interface ScoredLeg {
  leg: ParleyLeg
  probability: number | null
}

/** Agrega la ficha de investigación (y su nota) a una pata. */
export function withResearch(
  leg: ParleyLeg,
  probability: number | null,
  research: MatchResearch | null,
  tight: TightReason = null,
): ParleyLeg {
  if (!research) {
    // Sin investigación: el motivo del cambio queda en la nota de la pata.
    if (!tight || leg.market === 'Gana') return leg
    const why = `Cruce parejo (${TIGHT_REASON_TEXT[tight]}): se evita "Gana ML"`
    return { ...leg, note: leg.note ? `${why} · ${leg.note}` : why }
  }
  const investigacion = legResearchFor(leg, probability, research)
  if (tight) investigacion.parejo = TIGHT_REASON_TEXT[tight]
  if (tight && leg.market !== 'Gana') {
    investigacion.conclusion = `Cruce parejo (${TIGHT_REASON_TEXT[tight]}): se evita "Gana ML". ${investigacion.conclusion}`
  }
  const note =
    !leg.esDatoReal && typeof probability === 'number'
      ? `Investigación ${investigacion.fuente} · prob. estimada ${Math.round(probability * 100)}% · cuota estimada editable (no de la API)`
      : leg.note
  return { ...leg, investigacion, note }
}

/**
 * Opciones de mercado de un partido, con cuota real si existe y, si no,
 * estimada por el modelo (con la investigación previa si hay datos). En
 * fútbol se suman córners (modelo) y los mercados editables (Amarillas,
 * Tiro al Arco de Jugador, Atajadas del Arquero). Las patas reales de la app
 * no cubiertas se agregan al final.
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
  const resolved: ScoredLeg[] = options
    // Córners: sin la opción "Igual" (se liquida como nula).
    .filter((option) => !option.key.startsWith('c-e'))
    .map((option) => ({
      leg: withResearch(resolveOption(ref, option, quotes).leg, option.probability, research),
      probability: option.probability,
    }))
  const seen = new Set(resolved.map(({ leg }) => leg.id))
  if (ref.sport === 'futbol' && resolved.length > 0) {
    const template = resolved[0].leg
    const event = { key: ref.key, sport: ref.sport, event: template.event, home: ref.home, away: ref.away, template }
    for (const pick of EDITABLE_PICKS) {
      const leg = buildFreeLeg(event, pick, realLegs)
      if (seen.has(leg.id) || !(leg.odds > 1)) continue
      seen.add(leg.id)
      resolved.push({ leg: withResearch(leg, null, research), probability: null })
    }
  }
  // Las patas reales ya usadas por una opción conservan su id.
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

/** Probabilidades de victoria del partido según las opciones "Gana" del modelo. */
export function outcomeOf(scored: ScoredLeg[], ref: Pick<MatchRef, 'home' | 'away'>): MatchOutcome | null {
  const winner = (name: string) =>
    scored.find((item) => item.leg.market === 'Gana' && item.probability !== null && sameTeamName(item.leg.selection, name))?.probability ?? null
  const home = winner(ref.home)
  const away = winner(ref.away)
  if (home === null || away === null) return null
  const draw = scored.find((item) => item.leg.market === 'Gana' && normalizeText(item.leg.selection) === 'empate')?.probability ?? null
  return { home, draw, away }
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
 * Mercado con más respaldo (Gana, Doble oportunidad, Ambos Marcan, Más/Menos
 * 1.5 o 2.5): probabilidad del modelo y, si hay investigación, la frecuencia
 * real. En un cruce parejo no se elige "Gana ML" si hay alternativa.
 * `onlyReal` limita a cuotas reales.
 */
export function researchPick(
  scored: ScoredLeg[],
  research: MatchResearch | null,
  options: { tight?: boolean; onlyReal?: boolean } = {},
): ParleyLeg | null {
  const pick = pickBestOption(
    scored
      .filter((item): item is { leg: ParleyLeg; probability: number } => item.probability !== null && item.leg.odds > 1)
      .filter((item) => !options.onlyReal || item.leg.esDatoReal)
      .map(({ leg, probability }) => ({ leg, probability })),
    research,
    options.tight ?? false,
  )
  return pick?.leg ?? null
}

/** Por qué el cruce es parejo (o null) con las opciones ya calculadas. */
export function tightReasonFor(scored: ScoredLeg[], ref: Pick<MatchRef, 'home' | 'away'>, research: MatchResearch | null): TightReason {
  return tightMatchReason(outcomeOf(scored, ref), research)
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
  const tight = tightReasonFor(scored, ref, research)
  let leg: ParleyLeg | null
  if (!hasReal) {
    // Sin cuotas: el mercado con más respaldo (en cruce parejo, sin "Gana ML").
    leg = researchPick(scored, research, { tight: tight !== null }) ?? defaultLeg(options)
  } else if (tight) {
    // Cruce parejo con cuotas reales: primero otra cuota real (doble
    // oportunidad, goles, ambos marcan) y si no, la estimada más coherente.
    const realAlternative = researchPick(scored, research, { tight: true, onlyReal: true })
    const estimated = researchPick(scored, research, { tight: true })
    leg =
      realAlternative && realAlternative.market !== 'Gana'
        ? realAlternative
        : estimated && estimated.market !== 'Gana'
          ? estimated
          : defaultLeg(options)
  } else {
    leg = defaultLeg(options)
  }
  if (leg && tight && leg.market !== 'Gana') {
    const probability = scored.find((item) => item.leg.id === leg?.id)?.probability ?? null
    leg = withResearch(leg, probability, research, tight)
  }
  return leg ? { leg, options, tight } : null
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
