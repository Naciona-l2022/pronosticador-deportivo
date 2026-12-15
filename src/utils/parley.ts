import type {
  Market,
  Parley,
  ParleyFilters,
  RiskLevel,
  Sport,
} from '../types'
import { normalizeText } from './format'
import {
  assignRiskLevel,
  calculateRiskLevel,
  calculateTotalOdds,
  type RiskAssignment,
  type RiskFit,
} from './parleyCalculator'

/* -------------------------------------------------------------------------- */
/*                                   Deportes                                 */
/* -------------------------------------------------------------------------- */

interface SportMeta {
  label: string
  /** Clases del chip de deporte dentro de la tarjeta. */
  chipClass: string
  /** Color del icono dentro de los filtros. */
  iconClass: string
}

export const SPORTS_META: Record<Sport, SportMeta> = {
  futbol: {
    label: 'Fútbol',
    chipClass: 'border-sky-400/25 bg-sky-400/10 text-sky-300',
    iconClass: 'text-sky-400',
  },
  baloncesto: {
    label: 'Baloncesto',
    chipClass: 'border-orange-400/25 bg-orange-400/10 text-orange-300',
    iconClass: 'text-orange-400',
  },
  tenis: {
    label: 'Tenis',
    chipClass: 'border-violet-400/25 bg-violet-400/10 text-violet-300',
    iconClass: 'text-violet-400',
  },
}

export const SPORT_ORDER: Sport[] = ['futbol', 'baloncesto', 'tenis']

/* -------------------------------------------------------------------------- */
/*                                Niveles de riesgo                            */
/* -------------------------------------------------------------------------- */

interface RiskMeta {
  id: RiskLevel
  label: string
  /** Etiqueta corta para los filtros. */
  shortLabel: string
  /** Rango de cuota mostrado al usuario. */
  range: string
  description: string
  /** Chip / badge. */
  badgeClass: string
  /** Punto de color. */
  dotClass: string
  /** Texto de acento. */
  textClass: string
  /** Barra de progreso / línea superior. */
  barClass: string
  /** Fondo suave para bloques de sección. */
  surfaceClass: string
  /** Anillo para estados activos. */
  ringClass: string
}

export const RISK_META: Record<RiskLevel, RiskMeta> = {
  moderada: {
    id: 'moderada',
    label: 'Riesgo moderado',
    shortLabel: 'Moderada',
    range: '2.00x – 3.00x',
    description: 'Pocas patas y favoritos con respaldo. La base del portafolio.',
    badgeClass: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    dotClass: 'bg-emerald-400',
    textClass: 'text-emerald-300',
    barClass: 'bg-emerald-400',
    surfaceClass: 'from-emerald-400/[0.07]',
    ringClass: 'ring-emerald-400/40',
  },
  riesgo: {
    id: 'riesgo',
    label: 'Riesgo alto',
    shortLabel: 'Riesgo',
    range: '5.00x – 10.00x',
    description: 'Combinadas con valor de mercado. Más patas, más volatilidad.',
    badgeClass: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
    dotClass: 'bg-amber-400',
    textClass: 'text-amber-300',
    barClass: 'bg-amber-400',
    surfaceClass: 'from-amber-400/[0.07]',
    ringClass: 'ring-amber-400/40',
  },
  super_riesgo: {
    id: 'super_riesgo',
    label: 'Súper riesgo',
    shortLabel: 'Súper riesgo',
    range: '10.00x+',
    description: 'Cuotas altas con alta varianza. Solo para tickets pequeños.',
    badgeClass: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
    dotClass: 'bg-rose-400',
    textClass: 'text-rose-300',
    barClass: 'bg-rose-400',
    surfaceClass: 'from-rose-400/[0.07]',
    ringClass: 'ring-rose-400/40',
  },
}

export const RISK_ORDER: RiskLevel[] = ['moderada', 'riesgo', 'super_riesgo']

/** Marca del nivel asignado por cercanía: "Moderada −", "Moderada +", "Riesgo −". */
export const RISK_FIT_SUFFIX: Record<RiskFit, string> = {
  en_rango: '',
  por_debajo: ' −',
  por_encima: ' +',
}

/**
 * Nivel de un parley según su cuota total actual: el tramo oficial que le
 * corresponde o, entre tramos, el más cercano. Ningún parley queda sin nivel.
 */
export function parleyRiskAssignment(parley: Parley): RiskAssignment {
  return assignRiskLevel(calculateTotalOdds(parley.legs)) ?? { level: 'moderada', fit: 'por_debajo' }
}

/** Texto explicativo cuando la cuota quedó entre tramos. */
export function riskFitNote(totalOdds: number, assignment: RiskAssignment): string | null {
  if (assignment.fit === 'en_rango') return null
  const meta = RISK_META[assignment.level]
  return `${totalOdds.toFixed(2)}x queda ${
    assignment.fit === 'por_debajo' ? 'por debajo' : 'por encima'
  } de ${meta.range}: se clasifica como ${meta.label}, el tramo más cercano.`
}

export const RISK_FILTERS: { id: RiskLevel | 'todos'; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'moderada', label: 'Moderada 2x–3x' },
  { id: 'riesgo', label: 'Riesgo 5x–10x' },
  { id: 'super_riesgo', label: 'Súper riesgo 10x+' },
]

/* -------------------------------------------------------------------------- */
/*                                   Mercados                                 */
/* -------------------------------------------------------------------------- */

export const MARKET_LABELS: Record<Market, string> = {
  Gana: 'Gana',
  'Gana o Empata': 'Gana o Empata',
  'Ambos Marcan': 'Ambos Marcan',
  Goles: 'Goles',
  'Tiros de Esquina': 'Tiros de Esquina',
  Amarillas: 'Amarillas',
  'Tiro al Arco de Jugador': 'Tiro al Arco de Jugador',
}

export const SUPPORTED_MARKETS: Market[] = [
  'Gana',
  'Gana o Empata',
  'Ambos Marcan',
  'Goles',
  'Tiros de Esquina',
  'Amarillas',
  'Tiro al Arco de Jugador',
]

/* -------------------------------------------------------------------------- */
/*                              Cálculos del parley                           */
/* -------------------------------------------------------------------------- */

export { calculateRiskLevel, calculateTotalOdds }

export function getRiskMeta(totalOdds: number): RiskMeta | null {
  const level = calculateRiskLevel(totalOdds)
  return level ? RISK_META[level] : null
}

/* -------------------------------------------------------------------------- */
/*                           Confianza del análisis                           */
/* -------------------------------------------------------------------------- */

export interface ConfidenceMeta {
  label: string
  textClass: string
  barClass: string
}

export function getConfidenceMeta(confidence: number): ConfidenceMeta {
  if (confidence >= 80) {
    return {
      label: 'Alta',
      textClass: 'text-emerald-300',
      barClass: 'bg-emerald-400',
    }
  }
  if (confidence >= 60) {
    return {
      label: 'Media',
      textClass: 'text-amber-300',
      barClass: 'bg-amber-400',
    }
  }
  return {
    label: 'Exploratoria',
    textClass: 'text-rose-300',
    barClass: 'bg-rose-400',
  }
}

/* -------------------------------------------------------------------------- */
/*                            Filtros y agrupación                            */
/* -------------------------------------------------------------------------- */

/** Campos que se indexan para el buscador (equipo, jugador, torneo...). */
export function buildSearchIndex(parley: Parley): string {
  const sports = parley.sports.map((sport) => SPORTS_META[sport].label).join(' ')
  const legs = parley.legs
    .map((leg) =>
      [
        leg.event,
        leg.competition,
        leg.selection,
        leg.market,
        leg.line,
        SPORTS_META[leg.sport].label,
      ].join(' '),
    )
    .join(' ')

  return normalizeText(`${parley.title} ${sports} ${legs}`)
}

export function matchesQuery(parley: Parley, query: string): boolean {
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const index = buildSearchIndex(parley)
  return tokens.every((token) => index.includes(token))
}

export function filterParleys(parleys: Parley[], filters: ParleyFilters): Parley[] {
  return parleys.filter((parley) => {
    if (filters.sport !== 'todos' && !parley.sports.includes(filters.sport)) {
      return false
    }
    if (filters.risk !== 'todos' && parleyRiskAssignment(parley).level !== filters.risk) {
      return false
    }
    return matchesQuery(parley, filters.query)
  })
}

export interface RiskSection {
  meta: RiskMeta
  parleys: Parley[]
}

/** Agrupa los parleys por rango de riesgo, en orden de menor a mayor. */
export function groupByRisk(parleys: Parley[]): RiskSection[] {
  return RISK_ORDER.map((level) => ({
    meta: RISK_META[level],
    parleys: parleys.filter((parley) => parleyRiskAssignment(parley).level === level),
  })).filter((section) => section.parleys.length > 0)
}

export function countByRisk(parleys: Parley[]): Record<RiskLevel, number> {
  const counts: Record<RiskLevel, number> = {
    moderada: 0,
    riesgo: 0,
    super_riesgo: 0,
  }
  for (const parley of parleys) {
    counts[parleyRiskAssignment(parley).level] += 1
  }
  return counts
}

export function getParleySports(parley: Parley): Sport[] {
  return SPORT_ORDER.filter((sport) => parley.sports.includes(sport))
}
