import type { MatchDetail, MatchRef } from '../services/matchDetailService'
import { legsForRef } from '../services/matchDetailService'
import type { ParleyLeg } from '../types'
import { normalizeText } from './format'
import { marketInputFor, realQuotesFor, resolveOption } from './matchMarkets'
import { buildPrediction, type MarketOption } from './matchModel'
import { bogotaDateKey } from './week'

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

/** Clave única de un partido (deporte, equipos y día en Bogotá). */
export function matchKeyOf(ref: Pick<MatchRef, 'sport' | 'home' | 'away' | 'start'>): string {
  const day = Number.isFinite(Date.parse(ref.start)) ? bogotaDateKey(Date.parse(ref.start)) : ''
  return `${ref.sport}|${normalizeText(ref.home)}|${normalizeText(ref.away)}|${day}`
}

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

/**
 * Opciones de mercado de un partido, con cuota real si existe y, si no,
 * estimada por el modelo. Las patas reales de la app no cubiertas por el
 * modelo (p. ej. córners de API-Sports) se agregan al final.
 */
export function legOptionsFor(ref: MatchRef, selections: ParleyLeg[], detail: MatchDetail | null): ParleyLeg[] {
  const realLegs = legsForRef(ref, selections)
  const prediction = buildPrediction(marketInputFor(ref, detail, realLegs), ref.home, ref.away)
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
  const resolved = options.map((option) => resolveOption(ref, option, quotes).leg)
  const seen = new Set(resolved.map((leg) => leg.id))
  // Las patas reales ya usadas por una opción del modelo conservan su id.
  const extraReal = realLegs.filter((leg) => !seen.has(leg.id))
  return [...resolved, ...extraReal]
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

export function autoLegFor(ref: MatchRef, selections: ParleyLeg[], detail: MatchDetail | null): AutoLegChoices | null {
  if (!ref.home.trim() || !ref.away.trim()) return null
  const options = legOptionsFor(ref, selections, detail)
  const leg = defaultLeg(options)
  return leg ? { leg, options } : null
}

export interface AutoTicket {
  legs: ParleyLeg[]
  alternatives: Record<string, ParleyLeg[]>
  /** Partidos con al menos una cuota real (incluida la guardada). */
  realCount: number
  /** Partidos que no se pudieron armar (sin equipos u hora). */
  skipped: number
}

/**
 * Arma el ticket con los partidos elegidos. `loadDetail` (ESPN, gratis)
 * aporta cuotas reales de DraftKings si responde a tiempo; si no, se sigue
 * con lo disponible (nunca bloquea).
 */
export async function buildAutoTicket(
  refs: MatchRef[],
  selections: ParleyLeg[],
  loadDetail?: (ref: MatchRef) => Promise<MatchDetail | null>,
  timeoutMs = 3500,
): Promise<AutoTicket> {
  const withTimeout = (promise: Promise<MatchDetail | null>) =>
    Promise.race([
      promise.catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ])
  const details = await Promise.all(refs.map((ref) => (loadDetail ? withTimeout(loadDetail(ref)) : Promise.resolve(null))))
  const legs: ParleyLeg[] = []
  const alternatives: Record<string, ParleyLeg[]> = {}
  let realCount = 0
  let skipped = 0
  refs.forEach((ref, index) => {
    const choice = autoLegFor(ref, selections, details[index])
    if (!choice) {
      skipped += 1
      return
    }
    legs.push(choice.leg)
    alternatives[choice.leg.id] = choice.options
    if (choice.leg.esDatoReal) realCount += 1
  })
  return { legs, alternatives, realCount, skipped }
}
