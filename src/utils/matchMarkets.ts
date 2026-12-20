import { researchExpectedGoals, researchHomeWin, type MatchResearch } from './matchResearch'
import type { MatchDetail, MatchRef, RealQuote } from '../services/matchDetailService'
import { espnQuotes } from '../services/matchDetailService'
import type { ParleyLeg } from '../types'
import { normalizeText } from './format'
import { estimatedOdds, type MarketInput, type MarketOption } from './matchModel'
import { sameTeamName } from './parleySettlement'

/**
 * Une el modelo de la ficha con las cuotas reales disponibles:
 * - Pata real de la app (The Odds API / API-Sports) si existe la misma
 *   selección.
 * - Cuota real de DraftKings publicada por ESPN.
 * - Si no hay ninguna, cuota estimada por el modelo, marcada como
 *   "Cuota estimada · editable" (nunca como cuota real).
 */

/** Lado del total (más / menos) y su línea, de "Más de 2.5". */
function parseTotal(line: string): { side: 'over' | 'under'; point: number } | null {
  const match = /^(más|mas|menos)\s+de\s+([\d.,]+)/i.exec(line.trim())
  if (!match) return null
  const point = Number(match[2].replace(',', '.'))
  return Number.isFinite(point) ? { side: /^men/i.test(match[1]) ? 'under' : 'over', point } : null
}

function sameSide(a: string, b: string): boolean {
  const left = normalizeText(a)
  const right = normalizeText(b)
  if (left === right) return true
  const generic = /^(empate|total del partido|ambos equipos|local o visitante|ningun gol)$/
  if (generic.test(left) || generic.test(right)) return false
  return sameTeamName(a, b)
}

function sameLine(a: string, b: string): boolean {
  const left = parseTotal(a)
  const right = parseTotal(b)
  if (left && right) return left.side === right.side && left.point === right.point
  return normalizeText(a) === normalizeText(b)
}

/** Datos de mercado para ajustar el modelo: ESPN primero; si no, la app. */
export function marketInputFor(
  ref: MatchRef,
  detail: MatchDetail | null,
  realLegs: ParleyLeg[],
  research: MatchResearch | null = null,
): MarketInput {
  const input: MarketInput = { sport: ref.sport }
  // Investigación previa: reemplaza el promedio genérico cuando faltan cuotas.
  input.researchGoals = researchExpectedGoals(research)
  input.researchHomeWin = researchHomeWin(research)
  const odds = detail?.odds ?? null
  if (odds?.moneyline) input.moneyline = odds.moneyline
  if (odds?.total) input.total = odds.total
  if (odds?.spread) input.spread = odds.spread

  if (!input.moneyline) {
    const fav = realLegs.find((leg) => leg.market === 'Gana')
    if (fav) {
      const side = sameTeamName(fav.selection, ref.home) ? 'home' : sameTeamName(fav.selection, ref.away) ? 'away' : null
      if (side) input.favorite = { side, odds: fav.odds }
    }
  }
  if (!input.total && ref.sport === 'futbol') {
    const goals = realLegs.find((leg) => leg.market === 'Goles' && normalizeText(leg.selection) === 'total del partido')
    const parsed = goals ? parseTotal(goals.line) : null
    if (goals && parsed) input.totalSide = { line: parsed.point, side: parsed.side, odds: goals.odds }
  }
  const corners = realLegs.find((leg) => leg.market === 'Tiros de Esquina')
  const cornerLine = corners ? parseTotal(corners.line) : null
  if (corners && cornerLine) {
    input.corners = {
      line: cornerLine.point,
      over: cornerLine.side === 'over' ? corners.odds : null,
      under: cornerLine.side === 'under' ? corners.odds : null,
    }
  }
  return input
}

/** Cuotas reales del partido: patas de la app y DraftKings (ESPN). */
export function realQuotesFor(ref: MatchRef, detail: MatchDetail | null, realLegs: ParleyLeg[]): RealQuote[] {
  const fromApp: RealQuote[] = realLegs.map((leg) => ({
    market: leg.market,
    line: leg.line,
    selection: leg.selection,
    odds: leg.odds,
    provider: leg.proveedor === 'API-Sports' ? 'API-Sports' : 'The Odds API',
    leg,
  }))
  return [...fromApp, ...espnQuotes(detail?.odds ?? null, ref)]
}

export function findQuote(option: Pick<MarketOption, 'market' | 'line' | 'selection'>, quotes: RealQuote[]): RealQuote | null {
  return (
    quotes.find(
      (quote) =>
        quote.market === option.market &&
        (option.market === 'Gana o Empata' || sameLine(quote.line, option.line)) &&
        sameSide(quote.selection, option.selection),
    ) ?? null
  )
}

function slug(value: string): string {
  return normalizeText(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
}

function baseLeg(ref: MatchRef): Pick<ParleyLeg, 'sport' | 'competition' | 'event' | 'inicio' | 'ligaKey' | 'escudos' | 'investigacion'> {
  return {
    sport: ref.sport,
    competition: ref.leagueName,
    event: `${ref.home} vs ${ref.away}`,
    inicio: ref.start,
    ...(ref.leagueKey ? { ligaKey: ref.leagueKey } : {}),
    escudos: {
      ...(ref.homeBadge ? { local: ref.homeBadge } : {}),
      ...(ref.awayBadge ? { visitante: ref.awayBadge } : {}),
    },
    investigacion: null,
  }
}

export interface ResolvedOption {
  leg: ParleyLeg
  real: boolean
  provider: RealQuote['provider'] | null
}

/**
 * Pata lista para el ticket a partir de una opción de la ficha. Las cuotas
 * reales nunca se tocan; las demás son estimadas y editables.
 */
export function resolveOption(ref: MatchRef, option: MarketOption, quotes: RealQuote[]): ResolvedOption {
  const quote = findQuote(option, quotes)
  if (quote?.leg) return { leg: quote.leg, real: true, provider: quote.provider }
  const id = `ficha-${slug(ref.key)}-${slug(`${option.market}-${option.line}-${option.selection}`)}`
  if (quote) {
    return {
      real: true,
      provider: quote.provider,
      leg: {
        ...baseLeg(ref),
        id,
        market: option.market,
        line: option.line,
        selection: option.selection,
        odds: quote.odds,
        note: `Cuota real de ${quote.provider} al abrir la ficha: puede cambiar en la casa de apuestas.`,
        consenso: null,
        esDatoReal: true,
        fuenteDato: 'API deportiva',
        proveedor: 'DraftKings (ESPN)',
      },
    }
  }
  const odds = estimatedOdds(option.probability)
  return {
    real: false,
    provider: null,
    leg: {
      ...baseLeg(ref),
      id,
      market: option.market,
      line: option.line,
      selection: option.selection,
      odds,
      note: `Ficha del partido · probabilidad del modelo ${(option.probability * 100).toFixed(1)}% · cuota estimada editable (no de la API)`,
      consenso: null,
      esDatoReal: false,
      fuenteDato: 'Cuota estimada',
      cuotaManual: true,
      cuotaEstimada: true,
    },
  }
}
