import type {
  Market,
  Parley,
  ParleyLeg,
  RiskFilter,
  RiskLevel,
  Sport,
  SportFilter,
} from '../types'
import { agendaTierAllowed, competitionTier, isNbaGame, PRIORITY_LABEL, prioritySortKey, type CompetitionTier } from './competitionPriority'
import { formatOdds, formatProbability, normalizeText } from './format'
import { RISK_META, SPORTS_META, SPORT_ORDER } from './parley'
import {
  calculateRiskLevel,
  calculateTotalOdds,
  combinedImpliedProbability,
  impliedProbability,
} from './parleyCalculator'
import { addDays, bogotaDateKey, formatLegDateTime } from './week'

/** Orden en el que se generan las propuestas. */
export const GENERATOR_RISK_ORDER: RiskLevel[] = [
  'moderada',
  'riesgo',
  'super_riesgo',
]

/** Confianza base de cada propuesta, ajustada luego por cantidad de patas. */
const RISK_CONFIDENCE: Record<RiskLevel, number> = {
  moderada: 80,
  riesgo: 64,
  super_riesgo: 46,
}

/** Cuota ideal para ordenar las propuestas de cada rango. */
const TARGET_ODDS: Record<RiskLevel, number> = {
  moderada: 2.5,
  riesgo: 7,
  super_riesgo: 14,
}

/**
 * Cantidad de patas permitida en cada rango. El nivel lo decide la cuota
 * total: con un solo deporte (pocos partidos) basta con 2 patas si la cuota
 * llega al rango, y se pueden sumar más del mismo deporte hasta el máximo.
 */
export const LEG_BOUNDS: Record<RiskLevel, { min: number; max: number }> = {
  moderada: { min: 2, max: 5 },
  riesgo: { min: 2, max: 6 },
  super_riesgo: { min: 2, max: 7 },
}

/** Cantidad de patas preferida al ordenar las propuestas. */
const TARGET_LEGS: Record<RiskLevel, number> = {
  moderada: 2,
  riesgo: 4,
  super_riesgo: 5,
}

/** Tope de selecciones para que la búsqueda de combinaciones siga siendo rápida. */
const MAX_POOL = 27
const MAX_LEGS = 7
const MIN_LEGS = 2
/** Por encima de esta cuota se deja de extender una combinación. */
const SEARCH_ODDS_CAP = 30
/** Tope de pasos de búsqueda: mantiene la generación por debajo de ~0,2 s. */
const MAX_SEARCH_STEPS = 150_000
/** Candidatos que se conservan por rango tras ordenar. */
const MAX_CANDIDATES = 400
const DEFAULT_PER_RISK = 1
/** Si se pide un único rango, se ofrecen más alternativas de ese rango. */
const SINGLE_RISK_PER_RISK = 3

interface PoolSelection {
  leg: ParleyLeg
  eventKey: string
  tier: CompetitionTier
}

/**
 * Pasadas del generador: primero solo la lista prioritaria (LaLiga, Premier,
 * Bundesliga, Serie A, Liga BetPlay, Copa Colombia, Copa del Rey, EFL Cup,
 * Copa de Italia, NBA); si un tramo no se cubre, se suman otras principales,
 * luego el resto de ligas y, al final, menores / juveniles como respaldo.
 */
const TIER_PASSES: CompetitionTier[] = [0, 1, 2, 3]

interface Combo {
  legs: ParleyLeg[]
  totalOdds: number
  risk: RiskLevel
}

interface ScoredCombo extends Combo {
  score: number
}

export interface GenerateDailyParleysOptions {
  /** Selecciones disponibles, reales o de respaldo. */
  selections: ParleyLeg[]
  /** Parleys ya presentes para no repetir la misma combinación. */
  existingParleys?: Parley[]
  /** Propuestas por cada rango de riesgo. */
  perRisk?: number
  /** Limita las patas a un deporte. 'todos' permite parleys mixtos. */
  sport?: SportFilter
  /** Limita la generación a un rango de riesgo. */
  risk?: RiskFilter
  /** Momento actual (para pruebas). Por defecto, Date.now(). */
  now?: number
  /**
   * Partidos de agenda de la lista prioritaria sin cuota de la API, con cuota
   * ESTIMADA editable (cuotaEstimada). Entran al pool, nunca como cuota real.
   */
  agendaSelections?: ParleyLeg[]
}

/** Selecciones aptas para el parley del día y cuántas se descartaron. */
export interface TodayPool {
  /** Selecciones con cuota real de partidos de HOY que aún no empiezan. */
  selections: ParleyLeg[]
  /** Partidos distintos de hoy por jugar. */
  events: number
  /** Fecha de hoy (Bogotá) como 'YYYY-MM-DD'. */
  todayKey: string
  /** Fecha de mañana (Bogotá) como 'YYYY-MM-DD'. */
  tomorrowKey: string
  /** Descartadas: datos de respaldo sin fecha / cuota manual. */
  withoutDate: number
  /** Descartadas: partidos fuera de hoy y mañana. */
  otherDay: number
  /** Descartadas: partidos de hoy que ya empezaron o terminaron. */
  started: number
  /** Partidos prioritarios de agenda con cuota estimada (solo en el generador). */
  agendaEvents?: number
}

/**
 * Filtro estricto del generador: solo partidos reales (cuota de la API y hora
 * de inicio conocida) de HOY o MAÑANA en hora de Colombia (America/Bogota) que
 * todavía no han empezado. Los datos de respaldo no tienen fecha, así que
 * nunca entran.
 */
export function todaySelections(selections: ParleyLeg[], now = Date.now()): TodayPool {
  const todayKey = bogotaDateKey(now)
  const tomorrowKey = addDays(todayKey, 1)
  const pool: TodayPool = {
    selections: [],
    events: 0,
    todayKey,
    tomorrowKey,
    withoutDate: 0,
    otherDay: 0,
    started: 0,
  }
  const events = new Set<string>()
  for (const selection of selections) {
    const start = selection.inicio ? Date.parse(selection.inicio) : Number.NaN
    if (!selection.esDatoReal || selection.cuotaManual || Number.isNaN(start)) {
      pool.withoutDate += 1
    } else if (bogotaDateKey(start) !== todayKey && bogotaDateKey(start) !== tomorrowKey) {
      pool.otherDay += 1
    } else if (start <= now) {
      pool.started += 1
    } else {
      pool.selections.push(selection)
      events.add(normalizeText(selection.event))
    }
  }
  pool.events = events.size
  return pool
}

export interface GeneratedParleysResult {
  parleys: Parley[]
  /** Rangos que no pudieron cubrirse con combinaciones nuevas. */
  missing: RiskLevel[]
  /** Mensaje listo para mostrar en la interfaz. */
  message: string
}

function cloneLeg(leg: ParleyLeg): ParleyLeg {
  return {
    ...leg,
    investigacion: leg.investigacion
      ? {
          ...leg.investigacion,
          racha: [...leg.investigacion.racha],
          promedioClave: { ...leg.investigacion.promedioClave },
        }
      : null,
    consenso: leg.consenso ? { ...leg.consenso } : leg.consenso,
  }
}

function isValidSelection(selection: ParleyLeg): boolean {
  return (
    typeof selection.id === 'string' &&
    selection.id.length > 0 &&
    Number.isFinite(selection.odds) &&
    selection.odds >= 1.01 &&
    Boolean(selection.event) &&
    Boolean(selection.selection)
  )
}

/** Alterna mercados dentro de un deporte, con las patas en vivo primero. */
function interleaveMarkets(legs: ParleyLeg[]): ParleyLeg[] {
  const byMarket = new Map<Market, ParleyLeg[]>()
  for (const leg of legs) {
    byMarket.set(leg.market, [...(byMarket.get(leg.market) ?? []), leg])
  }
  const queues = [...byMarket.values()].map((list) => [
    ...list.filter((leg) => leg.esDatoReal),
    ...list.filter((leg) => !leg.esDatoReal),
  ])

  const ordered: ParleyLeg[] = []
  for (let cursor = 0; ordered.length < legs.length; cursor += 1) {
    for (const queue of queues) {
      if (queue[cursor]) ordered.push(queue[cursor])
    }
  }
  return ordered
}

/**
 * Primero una selección de cada partido y después las demás: con un solo
 * deporte la muestra cubre el mayor número de partidos distintos, que es lo
 * que permite sumar patas (nunca dos del mismo partido) hasta la cuota.
 */
function spreadEvents(legs: ParleyLeg[]): ParleyLeg[] {
  const seen = new Map<string, number>()
  const ranked = legs.map((leg, order) => {
    const key = normalizeText(leg.event)
    const round = seen.get(key) ?? 0
    seen.set(key, round + 1)
    return { leg, round, order }
  })
  return ranked
    .sort((a, b) => a.round - b.round || a.order - b.order)
    .map((item) => item.leg)
}

/**
 * Toma una muestra equilibrada: alterna deportes y mercados para que las
 * propuestas no queden dominadas por una sola liga o un solo mercado.
 */
function buildPool(selections: ParleyLeg[], maxTier: CompetitionTier = 3): PoolSelection[] {
  const unique = new Map<string, ParleyLeg>()
  const tiers = new Map<string, CompetitionTier>()
  const sortKeys = new Map<string, number>()
  for (const selection of selections) {
    if (!isValidSelection(selection) || unique.has(selection.id)) continue
    const tier = competitionTier(selection)
    if (tier > maxTier) continue
    unique.set(selection.id, selection)
    tiers.set(selection.id, tier)
    sortKeys.set(selection.id, prioritySortKey(selection))
  }
  const tierOf = (leg: ParleyLeg) => tiers.get(leg.id) ?? 2
  const sortKeyOf = (leg: ParleyLeg) => sortKeys.get(leg.id) ?? 99

  // Dentro de cada deporte: principales primero (orden estable, sin perder la
  // variedad de partidos y mercados del orden anterior).
  const bySport = new Map<Sport, ParleyLeg[]>(
    SPORT_ORDER.map((sport) => [
      sport,
      spreadEvents(interleaveMarkets([...unique.values()].filter((leg) => leg.sport === sport)))
        .map((leg, order) => ({ leg, order }))
        .sort((a, b) => sortKeyOf(a.leg) - sortKeyOf(b.leg) || a.order - b.order)
        .map((item) => item.leg),
    ]),
  )

  const pool: PoolSelection[] = []
  let cursor = 0
  while (pool.length < MAX_POOL) {
    let added = false
    for (const sport of SPORT_ORDER) {
      const leg = bySport.get(sport)?.[cursor]
      if (!leg) continue
      pool.push({ leg, eventKey: normalizeText(leg.event), tier: tierOf(leg) })
      added = true
      if (pool.length >= MAX_POOL) break
    }
    if (!added) break
    cursor += 1
  }

  return pool
}

/** Por debajo de esta probabilidad de victoria directa, el cruce es parejo. */
const TIGHT_WIN = 0.55

/** Probabilidad de victoria de cada lado ("Gana") de un partido: investigación o cuotas. */
function winProbabilities(legs: ParleyLeg[]): number[] {
  const winners = legs.filter((leg) => leg.market === 'Gana' && normalizeText(leg.selection) !== 'empate' && leg.odds > 1)
  const draw = legs.find((leg) => leg.market === 'Gana' && normalizeText(leg.selection) === 'empate' && leg.odds > 1)
  // Con 1X2 completo se quita el margen de la casa; si no, 1 / (cuota · 1.05).
  const total = draw && winners.length === 2 ? [...winners, draw].reduce((sum, leg) => sum + 1 / leg.odds, 0) : null
  return winners.map((leg) => {
    const researched = leg.investigacion?.probabilidad
    if (typeof researched === 'number') return researched
    return total ? 1 / leg.odds / total : 1 / (leg.odds * 1.05)
  })
}

/**
 * Cruces parejos o difíciles (ningún lado llega al 55% o la investigación
 * marca empates frecuentes / rachas irregulares): si el partido tiene otros
 * mercados (doble oportunidad, ambos marcan, goles…), sus "Gana ML" salen
 * del grupo para no forzar el ganador. Sin alternativas, se conservan.
 */
function preferCoherentMarkets(candidates: ParleyLeg[]): ParleyLeg[] {
  const byEvent = new Map<string, ParleyLeg[]>()
  for (const leg of candidates) {
    const key = normalizeText(leg.event)
    byEvent.set(key, [...(byEvent.get(key) ?? []), leg])
  }
  const dropWinners = new Set<string>()
  for (const [key, legs] of byEvent) {
    if (!legs.some((leg) => leg.market !== 'Gana')) continue
    const probabilities = winProbabilities(legs)
    const tight =
      legs.some((leg) => Boolean(leg.investigacion?.parejo)) ||
      (probabilities.length > 0 && Math.max(...probabilities) < TIGHT_WIN)
    if (tight) dropWinners.add(key)
  }
  return candidates.filter((leg) => leg.market !== 'Gana' || !dropWinners.has(normalizeText(leg.event)))
}

/** Menor puntaje = mejor propuesta. */
function comboScore(combo: Combo): number {
  const sports = new Set(combo.legs.map((leg) => leg.sport)).size
  const markets = new Set(combo.legs.map((leg) => leg.market)).size
  const liveShare =
    combo.legs.filter((leg) => leg.esDatoReal).length / combo.legs.length
  // Prioridad de competición: cada pata de liga normal o menor resta puntos.
  const tierPenalty =
    combo.legs.reduce((total, leg) => total + competitionTier(leg), 0) / combo.legs.length
  // No llenar el parley solo con "Gana ML": penaliza más de la mitad de ganadores.
  const winnerShare = combo.legs.filter((leg) => leg.market === 'Gana').length / combo.legs.length

  return (
    Math.abs(Math.log(combo.totalOdds / TARGET_ODDS[combo.risk])) +
    Math.abs(combo.legs.length - TARGET_LEGS[combo.risk]) * 0.06 -
    (sports - 1) * 0.14 -
    (markets - 1) * 0.06 -
    liveShare * 0.35 +
    tierPenalty * 0.3 +
    Math.max(0, winnerShare - 0.5) * 0.8
  )
}

/** Firma estable para no volver a agregar la misma combinación. */
export function getParleySignature(parley: Pick<Parley, 'legs'>): string {
  const ids = parley.legs.map((leg) => leg.id).sort()
  return `${ids.join('|')}@${calculateTotalOdds(parley.legs).toFixed(2)}`
}

/**
 * Busca combinaciones válidas con una sola pata por partido:
 * Moderada 2–5 patas, Riesgo 3–5 y Súper riesgo 4–7.
 * La búsqueda se poda al superar la cuota tope o al cerrar un Súper riesgo.
 */
function findCombos(pool: PoolSelection[]): Record<RiskLevel, ScoredCombo[]> {
  const combos: Record<RiskLevel, ScoredCombo[]> = {
    moderada: [],
    riesgo: [],
    super_riesgo: [],
  }
  if (pool.length < MIN_LEGS) return combos

  const chosen: number[] = []
  const usedEvents = new Set<string>()
  let steps = 0

  function walk(start: number, product: number) {
    steps += 1
    if (steps > MAX_SEARCH_STEPS) return
    const size = chosen.length
    let risk: RiskLevel | null = null

    if (size >= MIN_LEGS) {
      risk = calculateRiskLevel(product)
      if (risk && size >= LEG_BOUNDS[risk].min && size <= LEG_BOUNDS[risk].max) {
        const legs = chosen.map((index) => pool[index].leg)
        const combo: Combo = { legs, totalOdds: calculateTotalOdds(legs), risk }
        const bucket = combos[risk]
        bucket.push({ ...combo, score: comboScore(combo) })
        // Con un solo deporte hay muchísimas combinaciones: se conservan las
        // mejores sobre la marcha para no ordenar millones al final.
        if (bucket.length >= MAX_CANDIDATES * 4) {
          bucket.sort((left, right) => left.score - right.score)
          bucket.length = MAX_CANDIDATES
        }
      }
    }

    if (size >= MAX_LEGS || product >= SEARCH_ODDS_CAP) return
    // Un Súper riesgo ya válido solo crecería en cuota: no se extiende más.
    if (risk === 'super_riesgo' && size >= LEG_BOUNDS.super_riesgo.min) return

    for (let index = start; index < pool.length; index += 1) {
      const { eventKey, leg } = pool[index]
      if (usedEvents.has(eventKey)) continue
      chosen.push(index)
      usedEvents.add(eventKey)
      walk(index + 1, product * leg.odds)
      usedEvents.delete(eventKey)
      chosen.pop()
    }
  }

  walk(0, 1)

  for (const risk of GENERATOR_RISK_ORDER) {
    combos[risk] = combos[risk]
      .sort((left, right) => left.score - right.score)
      .slice(0, MAX_CANDIDATES)
  }
  return combos
}

function legOverlap(a: Combo, b: Combo): number {
  const ids = new Set(a.legs.map((leg) => leg.id))
  const shared = b.legs.filter((leg) => ids.has(leg.id)).length
  return shared / Math.min(a.legs.length, b.legs.length)
}

/** Hallazgo corto por pata, indicando siempre de dónde sale el dato. */
function legFinding(leg: ParleyLeg): string {
  const label = `${leg.selection} (${leg.market} ${leg.line})`
  if (leg.esDatoReal) {
    const consensus = leg.consenso
    const when = formatLegDateTime(leg.inicio)
    const prefix = when ? `Cuota real · ${when}` : 'Cuota real'
    return consensus
      ? `${prefix} · ${label}: prob. implícita ${formatProbability(
          impliedProbability(leg.odds),
        )}, ${consensus.casas} casas, dispersión ${consensus.dispersion.toFixed(1)}%.`
      : `${prefix} · ${label}: prob. implícita ${formatProbability(
          impliedProbability(leg.odds),
        )}.`
  }
  if (leg.cuotaEstimada) {
    const when = formatLegDateTime(leg.inicio)
    return `Cuota estimada · editable${when ? ` · ${when}` : ''} · ${label}: partido real de la agenda sin cuota de la API; ajusta la cuota con la de tu casa.`
  }
  return `Respaldo · ${label}: ${
    leg.investigacion?.conclusion ?? leg.note ?? 'sin ficha estadística.'
  }`
}

function buildProposal(combo: Combo, index: number, title: string): Parley {
  const { risk, legs, totalOdds } = combo
  const sports = SPORT_ORDER.filter((sport) =>
    legs.some((leg) => leg.sport === sport),
  )
  const liveCount = legs.filter((leg) => leg.esDatoReal).length
  const estimatedCount = legs.filter((leg) => !leg.esDatoReal && leg.cuotaEstimada).length
  const fallbackCount = legs.length - liveCount - estimatedCount
  const probability = combinedImpliedProbability(legs)
  const minorCount = legs.filter((leg) => competitionTier(leg) === 3).length
  const topCount = legs.filter((leg) => competitionTier(leg) === 0).length
  const priorityText =
    topCount === legs.length
      ? ' Solo ligas prioritarias.'
      : minorCount > 0
        ? ` Incluye ${minorCount} ${minorCount === 1 ? 'pata' : 'patas'} de ligas menores o juveniles como respaldo (no había suficientes de las prioritarias en este tramo).`
        : ` ${topCount} de ${legs.length} patas de ligas prioritarias (${PRIORITY_LABEL}); el resto completa el tramo de cuota.`

  return {
    id: `generated-${Date.now().toString(36)}-${risk}-${index}-${Math.random()
      .toString(36)
      .slice(2, 7)}`,
    title,
    sports,
    legs: legs.map(cloneLeg),
    confidence: Math.max(35, RISK_CONFIDENCE[risk] - (legs.length - 2) * 2),
    analysis: `Propuesta automática de ${legs.length} patas con cuota ${formatOdds(
      totalOdds,
    )} dentro del rango ${RISK_META[risk].label} (${
      RISK_META[risk].range
    }). ${
      sports.length === 1
        ? `Solo ${SPORTS_META[sports[0]].label}`
        : `Combina ${sports.map((sport) => SPORTS_META[sport].label).join(', ')}`
    } sin repetir partido, solo con partidos reales de hoy y mañana. Desglose: ${liveCount} ${
      liveCount === 1 ? 'pata' : 'patas'
    } con cuota real${
      estimatedCount > 0
        ? `, ${estimatedCount} con cuota estimada editable (partidos prioritarios de agenda sin cuota de la API)`
        : ''
    } y ${fallbackCount} de respaldo. Probabilidad implícita combinada: ${formatProbability(
      probability,
    )}.${priorityText} Revisa cada selección antes de apostar.`,
    research: legs.map(legFinding),
    generated: true,
    custom: true,
  }
}

function buildTitle(combo: Combo, usedTitles: Set<string>): string {
  const names = combo.legs.slice(0, 2).map((leg) => leg.selection)
  const extra = combo.legs.length > 2 ? ` +${combo.legs.length - 2}` : ''
  const base = `${names.join(' + ')}${extra} · ${
    RISK_META[combo.risk].shortLabel
  }`

  let title = base
  let variant = 2
  while (usedTitles.has(title)) {
    title = `${base} · #${variant}`
    variant += 1
  }
  usedTitles.add(title)
  return title
}

/** "Hoy hay 3 partidos reales por jugar (7 selecciones)". */
function todaySummary(pool: TodayPool, scope: string): string {
  const agenda = pool.agendaEvents ?? 0
  const agendaText =
    agenda > 0
      ? ` y ${agenda === 1 ? '1 partido prioritario' : `${agenda} partidos prioritarios`} de agenda con cuota estimada editable`
      : ''
  if (pool.events === 0 && agenda > 0) {
    return `Hoy y mañana hay ${agenda === 1 ? '1 partido prioritario' : `${agenda} partidos prioritarios`}${scope} de agenda sin cuota de la API (se usa cuota estimada editable)`
  }
  if (pool.events === 0) {
    return `Hoy y mañana no hay partidos reales${scope} por jugar con cuotas disponibles`
  }
  const events = pool.events === 1 ? '1 partido real' : `${pool.events} partidos reales`
  const selections =
    pool.selections.length === 1 ? '1 selección' : `${pool.selections.length} selecciones`
  return `Hoy y mañana hay ${events}${scope} por jugar (${selections})${agendaText}`
}

function buildMessage(
  added: Parley[],
  missing: RiskLevel[],
  totalCombos: number,
  risks: RiskLevel[],
  sport: SportFilter,
  pool: TodayPool,
): string {
  const scope =
    sport === 'todos' ? '' : ` de ${SPORTS_META[sport].label}${sport === 'baloncesto' ? ' (NBA)' : ''}`
  // "Moderada (…), Riesgo (…) ni Súper riesgo (…)"
  const rangeText = (list: RiskLevel[]) => {
    const labels = list.map((risk) => `${RISK_META[risk].shortLabel} (${RISK_META[risk].range})`)
    return labels.length > 1 ? `${labels.slice(0, -1).join(', ')} ni ${labels.at(-1)}` : labels[0]
  }
  const noFiller = 'No se usan partidos de respaldo ni de otros días ni de otros deportes.'
  if (added.length === 0) {
    if (pool.events + (pool.agendaEvents ?? 0) < 2) {
      return `${todaySummary(pool, scope)}: se necesitan al menos 2 partidos distintos para un parley. ${noFiller}`
    }
    return totalCombos === 0
      ? `${todaySummary(pool, scope)}: no alcanzan para armar ${rangeText(risks)} con sus cuotas. ${noFiller}`
      : `${todaySummary(pool, scope)} y ya se generaron todas sus combinaciones. Vuelve a intentarlo cuando haya nuevas cuotas.`
  }

  const addedText =
    added.length === 1
      ? `Se agregó 1 propuesta nueva${scope} con partidos reales de hoy y mañana`
      : `Se agregaron ${added.length} propuestas nuevas${scope} con partidos reales de hoy y mañana`
  const summary = `${todaySummary(pool, scope)}.`

  if (missing.length === 0) {
    return risks.length === 1
      ? `${addedText} en ${rangeText(risks)}. ${summary}`
      : `${addedText}: una por cada rango de riesgo. ${summary}`
  }
  return `${addedText}. ${summary} No alcanzan para ${rangeText(missing)}: ${noFiller.toLowerCase()}`
}

/**
 * Genera los parleys del día con partidos reales de HOY (hora de Colombia)
 * que aún no empiezan. Cada parley respeta los rangos oficiales y usa una sola
 * pata por partido. Si los partidos de hoy no alcanzan para un rango, lo
 * informa en vez de rellenar con datos de respaldo o de otros días.
 */
export function generateDailyParleys({
  selections,
  existingParleys = [],
  perRisk,
  sport = 'todos',
  risk: riskFilter = 'todos',
  now = Date.now(),
  agendaSelections = [],
}: GenerateDailyParleysOptions): GeneratedParleysResult {
  const risks =
    riskFilter === 'todos' ? GENERATOR_RISK_ORDER : [riskFilter]
  // Filtro estricto por deporte; en baloncesto, solo partidos de la NBA
  // (nada de fútbol, tenis, EuroLeague ni otras ligas).
  const inScope = (leg: ParleyLeg) =>
    (sport === 'todos' || leg.sport === sport) && (leg.sport !== 'baloncesto' || isNbaGame(leg))
  const scopedSelections = selections.filter(inScope)
  // Solo partidos reales de HOY por jugar: nada de relleno sin fecha.
  const todayReal = todaySelections(scopedSelections, now)
  // Agenda prioritaria con cuota estimada: hoy o mañana (Bogotá), sin empezar.
  const tomorrowKey = todayReal.tomorrowKey
  const agenda = agendaSelections.filter((leg) => {
    if (leg.esDatoReal || !leg.cuotaEstimada || !leg.inicio) return false
    if (!inScope(leg)) return false
    const start = Date.parse(leg.inicio)
    if (!Number.isFinite(start) || start <= now) return false
    const day = bogotaDateKey(start)
    return (day === todayReal.todayKey || day === tomorrowKey) && agendaTierAllowed(leg)
  })
  const agendaEvents = new Set(agenda.map((leg) => normalizeText(leg.event)))
  for (const leg of todayReal.selections) agendaEvents.delete(normalizeText(leg.event))
  const today: TodayPool = { ...todayReal, agendaEvents: agendaEvents.size }
  const candidates = preferCoherentMarkets([
    ...todayReal.selections,
    ...agenda.filter((leg) => agendaEvents.has(normalizeText(leg.event))),
  ])
  // Juveniles, reservas y filiales quedan fuera mientras haya al menos 2
  // partidos profesionales (de cualquier liga de primera o segunda división).
  const professionalEvents = new Set(
    candidates.filter((leg) => competitionTier(leg) < 3).map((leg) => normalizeText(leg.event)),
  )
  const passes = TIER_PASSES.filter((tier) => tier < 3 || professionalEvents.size < 2)
  // Combinaciones por pasada (se calculan solo si hacen falta). Una pasada
  // con el mismo grupo de selecciones que la anterior no se repite.
  const passCombos = new Map<CompetitionTier, Record<RiskLevel, ScoredCombo[]> | null>()
  let lastPoolKey = ''
  const combosFor = (maxTier: CompetitionTier) => {
    if (!passCombos.has(maxTier)) {
      const pool = buildPool(candidates, maxTier)
      const poolKey = pool.map((item) => item.leg.id).join('|')
      passCombos.set(maxTier, poolKey === lastPoolKey ? null : findCombos(pool))
      lastPoolKey = poolKey
    }
    return passCombos.get(maxTier) ?? null
  }
  const usedSignatures = new Set(existingParleys.map(getParleySignature))
  const usedTitles = new Set(existingParleys.map((parley) => parley.title.trim()))
  const selected: Combo[] = []
  const parleys: Parley[] = []
  const missing: RiskLevel[] = []
  const requested =
    perRisk ?? (risks.length === 1 ? SINGLE_RISK_PER_RISK : DEFAULT_PER_RISK)
  const limit = Math.max(1, Math.min(3, Math.trunc(requested)))

  for (const risk of risks) {
    let addedForRisk = 0

    // Por prioridad: primero competiciones y clubes principales; solo si no
    // alcanzan para este tramo se suman ligas normales y luego menores.
    // Dentro de cada pasada: primero propuestas variadas y, si el rango
    // quedaría vacío (pocas selecciones), se acepta solapamiento.
    for (const maxTier of passes) {
      if (addedForRisk >= limit) break
      const combos = combosFor(maxTier)
      if (!combos) continue
      for (const allowOverlap of [false, true]) {
        if (allowOverlap && addedForRisk > 0) break
        for (const candidate of combos[risk]) {
          if (addedForRisk >= limit) break
          if (usedSignatures.has(getParleySignature(candidate))) continue
          if (
            !allowOverlap &&
            selected.some((chosen) => legOverlap(chosen, candidate) >= 0.6)
          ) {
            continue
          }

          usedSignatures.add(getParleySignature(candidate))
          selected.push(candidate)
          parleys.push(
            buildProposal(candidate, parleys.length, buildTitle(candidate, usedTitles)),
          )
          addedForRisk += 1
          if (allowOverlap) break
        }
      }
    }

    if (addedForRisk === 0) missing.push(risk)
  }

  return {
    parleys,
    missing,
    message: buildMessage(
      parleys,
      missing,
      risks.reduce(
        (total, risk) =>
          total +
          Math.max(0, ...[...passCombos.values()].map((combos) => combos?.[risk].length ?? 0)),
        0,
      ),
      risks,
      sport,
      today,
    ),
  }
}
