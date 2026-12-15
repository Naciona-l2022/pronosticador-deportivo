const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

const integerFormatter = new Intl.NumberFormat('es-CO', {
  maximumFractionDigits: 0,
})

/** Formatea un valor en pesos colombianos, sin decimales: "$ 20.000". */
export function formatCurrency(value: number): string {
  return copFormatter.format(Number.isFinite(value) ? value : 0)
}

/** Formatea un entero con separadores de miles: "20.000". */
export function formatInteger(value: number): string {
  return integerFormatter.format(Number.isFinite(value) ? value : 0)
}

/** Formatea una ganancia o pérdida con signo y sin espacio: "+$18.200", "-$20.000", "$0". */
export function formatSignedCurrency(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0
  // Se elimina el espacio de "es-CO" para dejar ganancias como "+$18.200".
  const amount = copFormatter.format(Math.abs(safeValue)).replace(/\s+/g, '')
  if (Math.round(safeValue) === 0) return amount

  const sign = safeValue > 0 ? '+' : '-'
  return `${sign}${amount}`
}

/** Formatea un porcentaje con 1 decimal: "40.0%". Valores ínfimos: "<0.1%". */
export function formatProbability(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0.0%'
  if (value < 0.1) return '<0.1%'
  return `${value.toFixed(1)}%`
}

export function formatOdds(odds: number): string {
  return `${odds.toFixed(2)}x`
}

export function formatConfidence(value: number): string {
  return `${Math.round(value)}/100`
}

/** Normaliza texto para búsquedas sin distinguir mayúsculas ni acentos. */
export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}
