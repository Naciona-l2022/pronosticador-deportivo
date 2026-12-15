import type {
  Market,
  Parley,
  ParleyLeg,
  RiskFilter,
  RiskLevel,
  Sport,
  SportFilter,
} from '../types'
import { formatOdds, normalizeText } from './format'
import { RISK_META, SPORTS_META, SPORT_ORDER } from './parley'
import { calculateRiskLevel, calculateTotalOdds } from './parleyCalculator'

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
  super_riesgo: 12,
}

/** Tope de selecciones para que la búsqueda de combinaciones siga siendo rápida. */
const MAX_POOL = 24
const MAX_LEGS = 5
const MIN_LEGS = 2
const DEFAULT_PER_RISK = 1
/** Si se pide un único rango, se ofrecen más alternativas de ese rango. */
const SINGLE_RISK_PER_RISK = 3

/** Mercados mutuamente excluyentes sobre el mismo partido. */
const WINNER_MARKETS = new Set<Market>(['Gana', 'Gana o Empata'])

interface PoolSelection {
  leg: ParleyLeg
  eventKey: string
  marketKey: string
  selectionKey: string
  lineKey: string
}

interface Combo {
  legs: ParleyLeg[]
  totalOdds: number
  risk: RiskLevel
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
}

export interface GeneratedParleysResult {
  parleys: Parley[]
  /** Rangos que no pudieron cubrirse con combinaciones nuevas. */
  missing: RiskLevel[]
  /** Mensaje listo para mostrar en la interfaz. */
  message: string
}

function cloneResearch(leg: ParleyLeg): ParleyLeg {
  return {
    ...leg,
    investigacion: leg.investigacion
      ? {
          ...leg.investigacion,
          racha: [...leg.investigacion.racha],
          promedioClave: { ...leg.investigacion.promedioClave },
        }
      : null,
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

/**
 * Toma una muestra equilibrada: alterna deportes para que la propuesta no
 * quede dominada por una sola liga cuando la API devuelve muchas selecciones.
 */
function buildPool(selections: ParleyLeg[]): PoolSelection[] {
  const unique = new Map<string, ParleyLeg>()
  for (const selection of selections) {
    if (!isValidSelection(selection) || unique.has(selection.id)) continue
    unique.set(selection.id, selection)
  }

  const bySport = new Map<Sport, ParleyLeg[]>(
    SPORT_ORDER.map((sport) => [sport, []]),
  )
  for (const selection of unique.values()) {
    bySport.get(selection.sport)?.push(selection)
  }

  const pool: PoolSelection[] = []
  let cursor = 0
  while (pool.length < MAX_POOL) {
    let added = false
    for (const sport of SPORT_ORDER) {
      const list = bySport.get(sport) ?? []
      const next = list[cursor]
      if (!next) continue
      const leg = next
      pool.push({
        leg,
        eventKey: normalizeText(leg.event),
        marketKey: normalizeText(leg.market),
        selectionKey: normalizeText(leg.selection),
        lineKey: normalizeText(leg.line),
      })
      added = true
      if (pool.length >= MAX_POOL) break
    }
    if (!added) break
    cursor += 1
  }

  return pool
}

/** Dos selecciones del mismo partido no pueden contradecirse. */
function isContradictory(a: PoolSelection, b: PoolSelection): boolean {
  if (a.eventKey !== b.eventKey) return false

  const sameMarket = a.marketKey === b.marketKey
  if (sameMarket && (a.selectionKey !== b.selectionKey || a.lineKey !== b.lineKey)) {
    return true
  }

  const bothWinnerMarkets =
    WINNER_MARKETS.has(a.leg.market) && WINNER_MARKETS.has(b.leg.market)
  return bothWinnerMarkets && a.selectionKey !== b.selectionKey
}

function comboScore(combo: Combo): number {
  const sports = new Set(combo.legs.map((leg) => leg.sport)).size
  const markets = new Set(combo.legs.map((leg) => leg.market)).size

  return (
    Math.abs(Math.log(combo.totalOdds / TARGET_ODDS[combo.risk])) +
    combo.legs.length * 0.07 -
    sports * 0.05 -
    markets * 0.02
  )
}

/** Firma estable para no volver a agregar la misma combinación. */
export function getParleySignature(parley: Pick<Parley, 'legs'>): string {
  const ids = parley.legs.map((leg) => leg.id).sort()
  return `${ids.join('|')}@${calculateTotalOdds(parley.legs).toFixed(2)}`
}

/**
 * Enumera combinaciones de 2 a 5 patas sin contradicciones del mismo partido.
 * El pool está acotado, así que el costo máximo es C(24, 5) ≈ 42.500 rutas.
 */
function findCombos(pool: PoolSelection[]): Record<RiskLevel, Combo[]> {
  const combos: Record<RiskLevel, Combo[]> = {
    moderada: [],
    riesgo: [],
    super_riesgo: [],
  }
  if (pool.length < MIN_LEGS) return combos

  const conflicts = pool.map((left) =>
    pool.map((right) => isContradictory(left, right)),
  )
  const chosen: number[] = []

  function walk(start: number) {
    if (chosen.length >= MIN_LEGS) {
      const legs = chosen.map((index) => pool[index].leg)
      const totalOdds = calculateTotalOdds(legs)
      const risk = calculateRiskLevel(totalOdds)
      if (risk) combos[risk].push({ legs, totalOdds, risk })
    }

    if (chosen.length >= MAX_LEGS) return

    for (let index = start; index < pool.length; index += 1) {
      if (chosen.some((picked) => conflicts[picked][index])) continue
      chosen.push(index)
      walk(index + 1)
      chosen.pop()
    }
  }

  walk(0)
  return combos
}

function legOverlap(a: Combo, b: Combo): number {
  const ids = new Set(a.legs.map((leg) => leg.id))
  const shared = b.legs.filter((leg) => ids.has(leg.id)).length
  return shared / Math.min(a.legs.length, b.legs.length)
}

function buildProposal(combo: Combo, index: number, title: string): Parley {
  const { risk, legs, totalOdds } = combo
  const sports = SPORT_ORDER.filter((sport) =>
    legs.some((leg) => leg.sport === sport),
  )
  const realCount = legs.filter((leg) => leg.esDatoReal).length
  const source =
    realCount === legs.length
      ? 'API deportiva'
      : realCount === 0
        ? 'Simulado / Respaldo'
        : 'datos mixtos (API + respaldo)'

  return {
    id: `generated-${Date.now().toString(36)}-${risk}-${index}-${Math.random()
      .toString(36)
      .slice(2, 7)}`,
    title,
    sports,
    legs: legs.map(cloneResearch),
    confidence: Math.max(35, RISK_CONFIDENCE[risk] - (legs.length - 2) * 2),
    analysis: `Propuesta automática de ${legs.length} patas con cuota ${formatOdds(
      totalOdds,
    )} dentro del rango ${RISK_META[risk].label} (${
      RISK_META[risk].range
    }). Combina ${sports
      .map((sport) => SPORTS_META[sport].label)
      .join(', ')}. Origen: ${source}. Revisa cada selección antes de apostar.`,
    research: legs
      .slice(0, 4)
      .map(
        (leg) =>
          leg.note ??
          (leg.investigacion
            ? `${leg.selection}: ${leg.investigacion.conclusion}`
            : `${leg.selection} · ${leg.market} ${leg.line}`),
      ),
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

function buildMessage(
  added: Parley[],
  missing: RiskLevel[],
  totalCombos: number,
  risks: RiskLevel[],
  sport: SportFilter,
): string {
  const scope = sport === 'todos' ? '' : ` de ${SPORTS_META[sport].label}`
  if (added.length === 0) {
    return totalCombos === 0
      ? `No hay combinaciones válidas${scope} en ${risks
          .map((risk) => RISK_META[risk].shortLabel)
          .join(', ')}. Se necesitan al menos dos partidos distintos con cuotas que encajen en el rango.`
      : 'No quedan combinaciones nuevas con estas selecciones. Cambia los filtros o vuelve a intentarlo más tarde.'
  }

  let addedText =
    added.length === 1
      ? `Se agregó 1 propuesta nueva${scope}`
      : `Se agregaron ${added.length} propuestas nuevas${scope}`
  const liveCount = added.filter((parley) =>
    parley.legs.every((leg) => leg.esDatoReal),
  ).length
  const fallbackCount = added.length - liveCount
  const sourceText =
    fallbackCount === 0
      ? ' con cuotas en vivo'
      : liveCount === 0
        ? ' con datos de respaldo'
        : ` (${liveCount} en vivo, ${fallbackCount} de respaldo)`
  addedText += sourceText

  if (missing.length === 0) {
    return risks.length === 1
      ? `${addedText} en ${RISK_META[risks[0]].shortLabel} (${RISK_META[risks[0]].range}).`
      : `${addedText}: una por cada rango de riesgo. Filtra el tablero por deporte o riesgo para revisarlas.`
  }

  const missingText = missing
    .map((risk) => RISK_META[risk].shortLabel)
    .join(' y ')
  return `${addedText}. Sin combinaciones nuevas para ${missingText}.`
}

/**
 * Genera propuestas diarias a partir de las selecciones disponibles.
 * Cada parley respeta los rangos oficiales y evita patas contradictorias
 * del mismo partido. Si un rango no es alcanzable, se omite con un mensaje.
 */
export function generateDailyParleys({
  selections,
  existingParleys = [],
  perRisk,
  sport = 'todos',
  risk: riskFilter = 'todos',
}: GenerateDailyParleysOptions): GeneratedParleysResult {
  const risks =
    riskFilter === 'todos' ? GENERATOR_RISK_ORDER : [riskFilter]
  const scopedSelections =
    sport === 'todos'
      ? selections
      : selections.filter((selection) => selection.sport === sport)
  // Las patas en vivo y las de respaldo nunca se mezclan en una propuesta:
  // primero se intenta con cuotas en vivo y, si un rango no sale, con respaldo.
  const liveCombos = findCombos(
    buildPool(scopedSelections.filter((selection) => selection.esDatoReal)),
  )
  const fallbackCombos = findCombos(
    buildPool(scopedSelections.filter((selection) => !selection.esDatoReal)),
  )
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
    for (const source of [liveCombos, fallbackCombos]) {
      if (addedForRisk > 0) break
      const candidates = [...source[risk]].sort(
        (left, right) => comboScore(left) - comboScore(right),
      )

      // Primera pasada: propuestas variadas. Segunda: si el rango quedaría vacío
      // (pocas selecciones), se acepta solapamiento con otras propuestas.
      for (const allowOverlap of [false, true]) {
        if (allowOverlap && addedForRisk > 0) break
        for (const candidate of candidates) {
          if (addedForRisk >= limit) break
          if (usedSignatures.has(getParleySignature(candidate))) continue
          if (
            !allowOverlap &&
            selected.some((chosen) => legOverlap(chosen, candidate) >= 0.7)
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
          total + liveCombos[risk].length + fallbackCombos[risk].length,
        0,
      ),
      risks,
      sport,
    ),
  }
}
