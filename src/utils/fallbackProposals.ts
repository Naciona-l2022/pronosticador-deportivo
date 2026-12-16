import type { CenterMatch } from '../services/matchCenterService'
import type { Market, ParleyLeg, RiskLevel, Sport } from '../types'
import { agendaOrigin, coveredByRealOdds } from './agendaLegs'
import { agendaTierAllowed, isNbaGame, prioritySortKey } from './competitionPriority'
import { calculateRiskLevel, calculateTotalOdds } from './parleyCalculator'
import { addDays, bogotaDateKey } from './week'

/**
 * Modo respaldo de "Parleys del día": cuando ninguna API entrega cuotas, se
 * proponen parleys con partidos REALES de la agenda (ESPN / calendario) y
 * cuotas ESTIMADAS de referencia. Cada pata va marcada como cuota estimada
 * (cuotaManual + cuotaEstimada, nunca esDatoReal) y se ajusta en "Armar
 * parley" antes de guardarla. No se inventan partidos ni estadísticas.
 */

interface EstimatedOption {
  kind: string
  market: Market
  line: string
  /** 'home' | 'away' usa el nombre del equipo; si no, el texto tal cual. */
  pick: 'home' | 'away' | 'Total del partido' | 'Ambos equipos'
  odds: number
}

/** Cuotas de referencia típicas de cada mercado (editables; no son de una casa). */
export const FALLBACK_ESTIMATES: Record<Sport, EstimatedOption[]> = {
  futbol: [
    { kind: 'goles15', market: 'Goles', line: 'Más de 1.5', pick: 'Total del partido', odds: 1.3 },
    { kind: 'doble', market: 'Gana o Empata', line: 'Doble oportunidad', pick: 'home', odds: 1.4 },
    { kind: 'ambos', market: 'Ambos Marcan', line: 'Sí', pick: 'Ambos equipos', odds: 1.85 },
    { kind: 'goles25', market: 'Goles', line: 'Más de 2.5', pick: 'Total del partido', odds: 1.95 },
    { kind: 'gana', market: 'Gana', line: 'ML', pick: 'home', odds: 2.1 },
  ],
  baloncesto: [
    { kind: 'gana-local', market: 'Gana', line: 'ML', pick: 'home', odds: 1.7 },
    { kind: 'gana-visita', market: 'Gana', line: 'ML', pick: 'away', odds: 2.1 },
  ],
  tenis: [
    { kind: 'gana-local', market: 'Gana', line: 'ML', pick: 'home', odds: 1.7 },
    { kind: 'gana-visita', market: 'Gana', line: 'ML', pick: 'away', odds: 2.1 },
  ],
}

/** Meta de cuota total, tope y patas mínimas por nivel (los mismos rangos de la app). */
const TARGETS: Record<RiskLevel, { target: number; max: number; minLegs: number; maxLegs: number }> = {
  moderada: { target: 2.5, max: 3, minLegs: 2, maxLegs: 4 },
  riesgo: { target: 7, max: 10, minLegs: 3, maxLegs: 6 },
  super_riesgo: { target: 14, max: Number.POSITIVE_INFINITY, minLegs: 4, maxLegs: 8 },
}

const MAX_MATCH_DURATION_MS: Record<Sport, number> = {
  futbol: 2 * 60 * 60 * 1000,
  baloncesto: 2.5 * 60 * 60 * 1000,
  tenis: 3 * 60 * 60 * 1000,
}

export interface FallbackProposal {
  level: RiskLevel
  legs: ParleyLeg[]
  totalOdds: number
}

function matchLike(match: CenterMatch) {
  return {
    sport: match.sport,
    ligaKey: match.leagueKey,
    competition: match.leagueName,
    event: `${match.home} vs ${match.away}`,
  }
}

function matchTier(match: CenterMatch): number {
  return prioritySortKey({
    sport: match.sport,
    ligaKey: match.leagueKey,
    competition: match.leagueName,
    event: `${match.home} vs ${match.away}`,
  })
}

/** Partidos de hoy y mañana (hora de Colombia) que aún no empiezan, sin repetidos. */
export function fallbackMatches(matches: CenterMatch[], sports: Sport[], now = Date.now()): CenterMatch[] {
  const today = bogotaDateKey(now)
  const tomorrow = addDays(today, 1)
  const seen = new Set<string>()
  return matches
    .filter((match) => {
      if (!sports.includes(match.sport) || (match.status !== 'upcoming' && match.status !== 'unknown')) return false
      if (!match.home.trim() || !match.away.trim()) return false
      // Baloncesto: solo partidos de la NBA (ni EuroLeague ni otras ligas).
      if (match.sport === 'baloncesto' && !isNbaGame(matchLike(match))) return false
      const start = Date.parse(match.start)
      if (!Number.isFinite(start) || start <= now) return false
      const day = bogotaDateKey(start)
      if (day !== today && day !== tomorrow) return false
      const key = `${match.sport}|${match.home}|${match.away}|${day}`.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return start + MAX_MATCH_DURATION_MS[match.sport] > now
    })
    // Competiciones y clubes principales primero; ligas menores / juveniles al final.
    .sort(
      (a, b) =>
        matchTier(a) - matchTier(b) || Date.parse(a.start) - Date.parse(b.start) || a.home.localeCompare(b.home),
    )
}

export function estimatedLeg(match: CenterMatch, option: EstimatedOption): ParleyLeg {
  const selection = option.pick === 'home' ? match.home : option.pick === 'away' ? match.away : option.pick
  return {
    id: `respaldo-${match.id}-${option.kind}`,
    sport: match.sport,
    competition: match.leagueName,
    event: `${match.home} vs ${match.away}`,
    market: option.market,
    line: option.line,
    selection,
    odds: option.odds,
    note: `${agendaOrigin(match)} · cuota estimada editable (referencia, no de la API)`,
    investigacion: null,
    inicio: match.start,
    eventoId: match.id.startsWith('odds:') ? match.id.slice(5) : undefined,
    ligaKey: match.leagueKey,
    escudos: { local: match.homeBadge ?? undefined, visitante: match.awayBadge ?? undefined },
    consenso: null,
    esDatoReal: false,
    fuenteDato: 'Cuota estimada',
    cuotaManual: true,
    cuotaEstimada: true,
  }
}

function buildLevel(level: RiskLevel, pool: CenterMatch[], offset: number): FallbackProposal | null {
  const { target, max, minLegs, maxLegs } = TARGETS[level]
  const legs: ParleyLeg[] = []
  let product = 1
  for (let step = 0; step < pool.length && legs.length < maxLegs; step++) {
    const match = pool[(offset + step) % pool.length]
    const reached = product >= target * 0.8 && calculateRiskLevel(product) === level
    if (legs.length >= minLegs && reached) break
    // Cuota buscada para esta pata: reparte lo que falta entre las patas mínimas restantes.
    const remainingLegs = Math.max(1, minLegs - legs.length)
    const wanted = Math.pow(target / product, 1 / remainingLegs)
    const options = FALLBACK_ESTIMATES[match.sport]
      .filter((option) => product * option.odds <= max)
      .sort((a, b) => Math.abs(Math.log(a.odds / wanted)) - Math.abs(Math.log(b.odds / wanted)))
    const option = options[0]
    if (!option) continue
    legs.push(estimatedLeg(match, option))
    product *= option.odds
  }
  if (legs.length < 2) return null
  const totalOdds = calculateTotalOdds(legs)
  return calculateRiskLevel(totalOdds) === level ? { level, legs, totalOdds } : null
}

/**
 * Una propuesta por nivel pedido (Moderada 2.00x–3.00x, Riesgo 5.00x–10.00x,
 * Súper riesgo 10.00x+) con una pata por partido. Si no hay partidos
 * suficientes para un nivel, ese nivel no se propone.
 */
export function buildFallbackProposals(
  matches: CenterMatch[],
  sports: Sport[],
  levels: RiskLevel[],
  now = Date.now(),
): FallbackProposal[] {
  const pool = fallbackMatches(matches, sports, now)
  if (pool.length < 2) return []
  return levels
    .map((level, index) => buildLevel(level, pool, (index * 3) % pool.length))
    .filter((proposal): proposal is FallbackProposal => proposal !== null)
}

/**
 * Partidos de agenda (hoy y mañana, sin empezar) de la lista prioritaria
 * (LaLiga, Premier League, Bundesliga, Serie A, Liga BetPlay, Copa Colombia,
 * Copa del Rey, EFL Cup, Copa de Italia, NBA) que NO tienen cuota real de la
 * API: entran al generador con cuotas estimadas editables (una opción por
 * mercado; el generador usa una sola pata por partido). Nunca se marcan como
 * cuota real.
 */
export function agendaEstimatedSelections(
  matches: CenterMatch[],
  real: ParleyLeg[],
  sports: Sport[],
  now = Date.now(),
): ParleyLeg[] {
  return fallbackMatches(matches, sports, now)
    .filter((match) => agendaTierAllowed(matchLike(match)) && !coveredByRealOdds(match, real))
    .flatMap((match) => FALLBACK_ESTIMATES[match.sport].map((option) => estimatedLeg(match, option)))
}
