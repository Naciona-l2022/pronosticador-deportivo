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
  /** Cabecera de tarjeta identificada por el color del tramo. */
  headerClass: string
  /** Borde translúcido teñido del tramo. */
  borderClass: string
  /** Resplandor suave del tramo. */
  glowClass: string
  /** Pastilla de filtro activa (iluminada). */
  activePillClass: string
}

export const RISK_META: Record<RiskLevel, RiskMeta> = {
  moderada: {
    id: 'moderada',
    label: 'Riesgo moderado',
    shortLabel: 'Moderada',
    range: '2.00x – 3.00x',
    description: 'Pocas patas y favoritos con respaldo. La base del portafolio.',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/[0.12] text-emerald-300 shadow-[0_0_14px_-4px_rgb(16_185_129_/_0.55)]',
    dotClass: 'bg-emerald-400 shadow-[0_0_6px_rgb(16_185_129_/_0.9)]',
    textClass: 'text-emerald-300',
    barClass: 'bg-emerald-500',
    surfaceClass: 'from-emerald-500/[0.08]',
    ringClass: 'ring-emerald-500/40',
    headerClass: 'border-emerald-500/20 bg-gradient-to-r from-emerald-500/[0.14] via-emerald-500/[0.05] to-transparent',
    borderClass: 'border-emerald-500/20 hover:border-emerald-500/40',
    glowClass: 'glow-win',
    activePillClass: 'border-emerald-500/45 bg-emerald-500/[0.14] text-emerald-200 shadow-[0_0_18px_-4px_rgb(16_185_129_/_0.6)]',
  },
  riesgo: {
    id: 'riesgo',
    label: 'Riesgo alto',
    shortLabel: 'Riesgo',
    range: '5.00x – 10.00x',
    description: 'Combinadas con valor de mercado. Más patas, más volatilidad.',
    badgeClass: 'border-amber-500/35 bg-amber-500/[0.12] text-amber-300 shadow-[0_0_14px_-4px_rgb(245_158_11_/_0.55)]',
    dotClass: 'bg-amber-400 shadow-[0_0_6px_rgb(245_158_11_/_0.9)]',
    textClass: 'text-amber-300',
    barClass: 'bg-amber-500',
    surfaceClass: 'from-amber-500/[0.08]',
    ringClass: 'ring-amber-500/40',
    headerClass: 'border-amber-500/20 bg-gradient-to-r from-amber-500/[0.14] via-amber-500/[0.05] to-transparent',
    borderClass: 'border-amber-500/20 hover:border-amber-500/40',
    glowClass: 'glow-risk',
    activePillClass: 'border-amber-500/45 bg-amber-500/[0.14] text-amber-200 shadow-[0_0_18px_-4px_rgb(245_158_11_/_0.6)]',
  },
  super_riesgo: {
    id: 'super_riesgo',
    label: 'Súper riesgo',
    shortLabel: 'Súper riesgo',
    range: '10.00x+',
    description: 'Cuotas altas con alta varianza. Solo para tickets pequeños.',
    badgeClass: 'border-red-500/35 bg-red-500/[0.12] text-red-300 shadow-[0_0_14px_-4px_rgb(239_68_68_/_0.55)]',
    dotClass: 'bg-red-400 shadow-[0_0_6px_rgb(239_68_68_/_0.9)]',
    textClass: 'text-red-300',
    barClass: 'bg-red-500',
    surfaceClass: 'from-red-500/[0.08]',
    ringClass: 'ring-red-500/40',
    headerClass: 'border-red-500/20 bg-gradient-to-r from-red-500/[0.14] via-red-500/[0.05] to-transparent',
    borderClass: 'border-red-500/20 hover:border-red-500/40',
    glowClass: 'glow-ruby',
    activePillClass: 'border-red-500/45 bg-red-500/[0.14] text-red-200 shadow-[0_0_18px_-4px_rgb(239_68_68_/_0.6)]',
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
  'Atajadas del Arquero': 'Atajadas del Arquero',
  'Sin empate': 'Doble oportunidad 12',
  'Ganador 1er tiempo': 'Ganador 1er tiempo',
  'Descanso/Final': 'Descanso/Final',
  'Marcador exacto': 'Marcador exacto',
  'Marca primero': 'Equipo que marca primero',
  'Puntos totales': 'Puntos totales',
  'Hándicap': 'Hándicap',
}

export const SUPPORTED_MARKETS: Market[] = [
  'Gana',
  'Gana o Empata',
  'Ambos Marcan',
  'Goles',
  'Tiros de Esquina',
  'Amarillas',
  'Tiro al Arco de Jugador',
  'Atajadas del Arquero',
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
