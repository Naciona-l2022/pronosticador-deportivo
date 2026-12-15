import type { ParleyLeg, RiskLevel } from '../types'

/** Cualquier objeto con cuota, suficiente para calcular una combinada. */
export interface OddsLeg {
  odds: number
}

export interface ParleyCalculation {
  totalOdds: number
  riskLevel: RiskLevel | null
}

/** Brecha entre la cuota actual y el rango oficial más cercano. */
export interface RiskRangeGap {
  /** Rango al que se puede llegar ajustando la cuota. */
  target: 'moderada' | 'riesgo'
  /** Cuánto falta para alcanzar el mínimo del rango objetivo. */
  missing: number
  /** Cuánto sobra sobre el máximo del rango anterior (solo en el hueco 3x–5x). */
  excess: number | null
}

export interface Payout {
  /** Monto base en COP. */
  stake: number
  /** Retorno total estimado en COP. */
  payout: number
  /** Ganancia neta estimada en COP. */
  profit: number
}

function roundOdds(value: number): number {
  // El epsilon evita que 2.475 quede como 2.47 por error de punto flotante.
  return Math.round((value + 1e-9) * 100) / 100
}

/**
 * Multiplica las cuotas de todas las patas y redondea el resultado a 2 decimales.
 * Las cuotas inválidas se ignoran para no romper el cálculo en vivo del simulador.
 */
export function calculateTotalOdds(legs: ReadonlyArray<OddsLeg>): number {
  if (legs.length === 0) return 0

  const product = legs.reduce((total, leg) => {
    const odds = Number.isFinite(leg.odds) && leg.odds > 0 ? leg.odds : 0
    return total * odds
  }, 1)

  return roundOdds(product)
}

/**
 * Clasifica una cuota total en los rangos oficiales de Pronosticador Pro:
 * - moderada: 2.00x a 3.00x (ambos incluidos)
 * - riesgo: 5.00x a menos de 10.00x
 * - super_riesgo: 10.00x o más
 *
 * El tramo entre 3.01x y 4.99x no pertenece a ningún rango. Devuelve null
 * también por debajo de 2.00x.
 */
export function calculateRiskLevel(totalOdds: number): RiskLevel | null {
  if (!Number.isFinite(totalOdds) || totalOdds <= 0) return null

  const total = roundOdds(totalOdds)
  if (total < 2) return null
  if (total <= 3) return 'moderada'
  if (total < 5) return null
  if (total < 10) return 'riesgo'
  return 'super_riesgo'
}

/**
 * Describe la brecha cuando la cuota no cae en Moderada, Riesgo o Súper riesgo.
 * Sirve para el aviso en vivo del constructor de parleys.
 */
export function getRiskRangeGap(totalOdds: number): RiskRangeGap | null {
  if (!Number.isFinite(totalOdds) || totalOdds <= 0) return null

  const total = roundOdds(totalOdds)
  if (total >= 2 && total <= 3) return null
  if (total >= 5) return null

  if (total < 2) {
    return {
      target: 'moderada',
      missing: roundOdds(2 - total),
      excess: null,
    }
  }

  return {
    target: 'riesgo',
    missing: roundOdds(5 - total),
    excess: roundOdds(total - 3),
  }
}

/** Calcula cuota combinada y nivel de riesgo en una sola llamada. */
export function calculateParley(legs: ReadonlyArray<OddsLeg>): ParleyCalculation {
  const totalOdds = calculateTotalOdds(legs)
  return {
    totalOdds,
    riskLevel: calculateRiskLevel(totalOdds),
  }
}

/**
 * Calcula retorno y ganancia en COP sin centavos (la moneda no usa decimales).
 */
export function calculatePayout(stake: number, totalOdds: number): Payout {
  const safeStake =
    Number.isFinite(stake) && stake > 0 ? Math.round(stake) : 0
  const safeOdds = Number.isFinite(totalOdds) && totalOdds > 0 ? totalOdds : 0
  const payout = Math.round(safeStake * safeOdds)

  return {
    stake: safeStake,
    payout,
    profit: payout - safeStake,
  }
}

function roundPercent(value: number): number {
  return Math.round((value + 1e-9) * 10) / 10
}

/** Probabilidad implícita de una cuota decimal: 1 / cuota × 100, con 1 decimal. */
export function impliedProbability(odds: number): number {
  if (!Number.isFinite(odds) || odds <= 0) return 0
  return roundPercent(100 / odds)
}

/**
 * Probabilidad implícita combinada del parley: producto de las probabilidades
 * de cada pata (= 1 / cuota total × 100), con 1 decimal.
 */
export function combinedImpliedProbability(legs: ReadonlyArray<OddsLeg>): number {
  if (legs.length === 0) return 0
  const product = legs.reduce(
    (total, leg) => total * (Number.isFinite(leg.odds) && leg.odds > 0 ? leg.odds : 1),
    1,
  )
  return roundPercent(100 / product)
}

/** Utilidad de conveniencia para calcular el retorno de un parley completo. */
export function calculateParleyPayout(
  legs: ReadonlyArray<ParleyLeg>,
  stake: number,
): Payout {
  return calculatePayout(stake, calculateTotalOdds(legs))
}
