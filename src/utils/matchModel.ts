import type { Market, Sport } from '../types'

/**
 * Modelo de probabilidades de la ficha del partido.
 *
 * - Fútbol: Poisson independiente (goles local / visitante) AJUSTADO a las
 *   cuotas reales del mercado (1X2 y total de goles, sin margen). De ahí salen
 *   doble oportunidad, 1er tiempo, descanso/final, más/menos, ambos marcan,
 *   quién marca primero y marcadores exactos.
 * - Baloncesto (NBA): margen y total con distribución normal ajustada al
 *   moneyline, hándicap y total del mercado.
 * - Sin cuotas del partido se usa un modelo base (promedios de referencia) y
 *   se avisa: es una referencia genérica, no un pronóstico de ese partido.
 *
 * Nada de esto es una cuota real: las cuotas que salen del modelo se marcan
 * siempre como "Cuota estimada · editable".
 */

export interface MarketInput {
  sport: Sport
  /** Cuotas decimales 1X2 (fútbol) o moneyline (sin empate). */
  moneyline?: { home: number; draw?: number | null; away: number } | null
  /** Total de goles / puntos con sus dos cuotas. */
  total?: { line: number; over: number; under: number } | null
  /** Hándicap (baloncesto): línea del local y cuotas de ambos lados. */
  spread?: { homeLine: number; homeOdds: number; awayOdds: number } | null
  /** Córners: línea y cuotas (solo si una API las entrega). */
  corners?: { line: number; over?: number | null; under?: number | null } | null
  /** Solo la cuota del favorito (The Odds API entrega una pata por mercado). */
  favorite?: { side: 'home' | 'away'; odds: number } | null
  /** Solo una cuota del total (un lado). */
  totalSide?: { line: number; side: 'over' | 'under'; odds: number } | null
  /**
   * Goles esperados (local, visitante) de la ficha de investigación: forma,
   * goles a favor / en contra, tabla y H2H. Se usan si no hay cuotas.
   */
  researchGoals?: { home: number; away: number } | null
  /** Probabilidad de victoria local de la investigación (NBA) si no hay cuotas. */
  researchHomeWin?: number | null
}

export type ModelSource = 'mercado' | 'parcial' | 'estadistica' | 'base'

export type OptionTag = 'segura' | 'segunda' | 'arriesgada'

export interface MarketOption {
  /** Id estable dentro del partido (para el ticket). */
  key: string
  label: string
  /** Probabilidad del modelo (0–1). */
  probability: number
  market: Market
  line: string
  selection: string
  tag?: OptionTag
}

export interface MarketCard {
  id: string
  title: string
  note?: string
  options: MarketOption[]
}

export type MarketGroupId = 'resultado' | 'goles' | 'marcador' | 'corners' | 'puntos'

export interface MarketGroup {
  id: MarketGroupId
  title: string
  cards: MarketCard[]
}

export interface MatchPrediction {
  source: ModelSource
  /** Probabilidades Local / Empate / Visitante (empate null sin empate). */
  outcome: { home: number; draw: number | null; away: number }
  groups: MarketGroup[]
  /** Goles esperados (fútbol). */
  expectedGoals?: { home: number; away: number }
  /** Media de córners usada y si viene del mercado. */
  corners?: { mean: number; fromMarket: boolean }
}

export const OPTION_TAG_LABEL: Record<OptionTag, string> = {
  segura: 'Más segura',
  segunda: '2.a más segura',
  arriesgada: 'Más arriesgada',
}

/* ------------------------------------------------------------------ */
/* Utilidades numéricas                                                */
/* ------------------------------------------------------------------ */

const MAX_GOALS = 10
/** Fracción de los goles que se marcan en el primer tiempo (referencia). */
const FIRST_HALF_SHARE = 0.45
/** Promedios de referencia sin cuotas del partido. */
const BASE_GOALS = { home: 1.45, away: 1.15 }
const BASE_CORNERS = 10
const BASE_NBA_HOME = 0.58
/** Desviación del margen final y del total en la NBA (puntos). */
const NBA_MARGIN_SD = 12.5
const NBA_TOTAL_SD = 18
/** Margen típico de una casa sobre una sola cuota (para cuotas parciales). */
const SINGLE_PRICE_MARGIN = 1.05

function poisson(lambda: number, max = MAX_GOALS): number[] {
  const out = [Math.exp(-lambda)]
  for (let k = 1; k <= max; k += 1) out.push((out[k - 1] * lambda) / k)
  return out
}

/** P(X > line) para una Poisson (línea con o sin decimales). */
function poissonOver(lambda: number, line: number): number {
  const pmf = poisson(lambda, 60)
  let below = 0
  for (let k = 0; k <= Math.floor(line); k += 1) below += pmf[k] ?? 0
  return Math.max(0, 1 - below)
}

function poissonExactly(lambda: number, value: number): number {
  return poisson(lambda, 60)[value] ?? 0
}

type Matrix = number[][]

/** Matriz de marcadores; la cola truncada se reparte para que sume 100 %. */
function scoreMatrix(home: number, away: number, max = MAX_GOALS): Matrix {
  const h = poisson(home, max)
  const a = poisson(away, max)
  const sh = h.reduce((sum, value) => sum + value, 0)
  const sa = a.reduce((sum, value) => sum + value, 0)
  return h.map((ph) => a.map((pa) => (ph / sh) * (pa / sa)))
}

function sumMatrix(matrix: Matrix, test: (home: number, away: number) => boolean): number {
  let total = 0
  matrix.forEach((row, i) => row.forEach((p, j) => {
    if (test(i, j)) total += p
  }))
  return total
}

/** Función de distribución normal estándar (aprox. de Abramowitz-Stegun). */
export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989423 * Math.exp((-x * x) / 2)
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  return x > 0 ? 1 - p : p
}

/** Inversa de la normal estándar (búsqueda binaria, suficiente aquí). */
export function normalQuantile(p: number): number {
  const target = Math.min(0.999, Math.max(0.001, p))
  let low = -6
  let high = 6
  for (let i = 0; i < 60; i += 1) {
    const mid = (low + high) / 2
    if (normalCdf(mid) < target) low = mid
    else high = mid
  }
  return (low + high) / 2
}

/** Probabilidades sin margen a partir de cuotas decimales del mismo mercado. */
export function fairProbabilities(odds: number[]): number[] {
  const implied = odds.map((value) => (value > 1 ? 1 / value : 0))
  const total = implied.reduce((sum, value) => sum + value, 0)
  return total > 0 ? implied.map((value) => value / total) : implied
}

/** Cuota estimada a partir de la probabilidad, con un margen típico del 5 %. */
export function estimatedOdds(probability: number): number {
  if (!(probability > 0)) return 0
  const odds = 1 / (probability * 1.05)
  return Math.round(Math.min(500, Math.max(1.01, odds)) * 100) / 100
}

/** Cuota americana (+150 / −120) → decimal. */
export function americanToDecimal(value: number | string | null | undefined): number | null {
  const number = typeof value === 'string' ? Number(value.replace(/^\+/, '')) : value
  if (typeof number !== 'number' || !Number.isFinite(number) || number === 0) return null
  const decimal = number > 0 ? 1 + number / 100 : 1 + 100 / Math.abs(number)
  return Math.round(decimal * 100) / 100
}

function formatLine(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : String(value)
}

/* ------------------------------------------------------------------ */
/* Etiquetas de confianza                                              */
/* ------------------------------------------------------------------ */

/**
 * Marca la opción más probable (Más segura), la segunda (con 3 o más
 * opciones) y la menos probable (Más arriesgada) de una tarjeta.
 */
export function tagOptions(options: MarketOption[]): MarketOption[] {
  if (options.length < 2) return options
  const ranked = [...options].sort((a, b) => b.probability - a.probability)
  const tags = new Map<string, OptionTag>()
  tags.set(ranked[0].key, 'segura')
  if (ranked.length >= 3) tags.set(ranked[1].key, 'segunda')
  const last = ranked[ranked.length - 1]
  if (last.probability < ranked[0].probability) tags.set(last.key, 'arriesgada')
  return options.map((option) => ({ ...option, tag: tags.get(option.key) }))
}

function card(id: string, title: string, options: MarketOption[], note?: string): MarketCard {
  return { id, title, note, options: tagOptions(options) }
}

/* ------------------------------------------------------------------ */
/* Fútbol                                                              */
/* ------------------------------------------------------------------ */

interface FootballFit {
  home: number
  away: number
  source: ModelSource
}

/**
 * Ajusta goles esperados (local, visitante) a las probabilidades del mercado
 * por búsqueda en rejilla: total esperado y reparto entre los dos equipos.
 */
export function fitFootball(input: MarketInput): FootballFit {
  const targets: { weight: number; error: (matrix: Matrix, total: number) => number }[] = []
  let source: ModelSource = 'base'

  if (input.moneyline && input.moneyline.draw && input.moneyline.home > 1 && input.moneyline.away > 1) {
    const [home, draw, away] = fairProbabilities([input.moneyline.home, input.moneyline.draw, input.moneyline.away])
    targets.push({
      weight: 1,
      error: (matrix) => {
        const ph = sumMatrix(matrix, (i, j) => i > j)
        const pd = sumMatrix(matrix, (i, j) => i === j)
        const pa = sumMatrix(matrix, (i, j) => i < j)
        return (ph - home) ** 2 + (pd - draw) ** 2 + (pa - away) ** 2
      },
    })
    source = 'mercado'
  } else if (input.favorite && input.favorite.odds > 1) {
    const fav = Math.min(0.95, 1 / (input.favorite.odds * SINGLE_PRICE_MARGIN))
    const side = input.favorite.side
    targets.push({
      weight: 1,
      error: (matrix) => (sumMatrix(matrix, (i, j) => (side === 'home' ? i > j : j > i)) - fav) ** 2,
    })
    source = 'parcial'
  }

  if (input.total && input.total.over > 1 && input.total.under > 1) {
    const [over] = fairProbabilities([input.total.over, input.total.under])
    const line = input.total.line
    targets.push({ weight: 1, error: (matrix) => (sumMatrix(matrix, (i, j) => i + j > line) - over) ** 2 })
    if (source === 'base') source = 'parcial'
  } else if (input.totalSide && input.totalSide.odds > 1) {
    const raw = Math.min(0.95, 1 / (input.totalSide.odds * SINGLE_PRICE_MARGIN))
    const over = input.totalSide.side === 'over' ? raw : 1 - raw
    const line = input.totalSide.line
    targets.push({ weight: 1, error: (matrix) => (sumMatrix(matrix, (i, j) => i + j > line) - over) ** 2 })
    if (source === 'base') source = 'parcial'
  }

  const research = input.researchGoals
  if (targets.length === 0) {
    return research ? { home: research.home, away: research.away, source: 'estadistica' } : { ...BASE_GOALS, source: 'base' }
  }

  // Sin dato del total, un ancla suave (2.6 goles, o el total de la
  // investigación si existe) evita soluciones extremas.
  const hasTotal = Boolean(input.total || input.totalSide)
  const anchor = research ? research.home + research.away : 2.6
  let best = { home: BASE_GOALS.home, away: BASE_GOALS.away, error: Number.POSITIVE_INFINITY }
  for (let total = 1.2; total <= 4.6; total += 0.05) {
    for (let share = 0.12; share <= 0.88; share += 0.01) {
      const home = total * share
      const away = total - home
      const matrix = scoreMatrix(home, away)
      let error = targets.reduce((sum, target) => sum + target.weight * target.error(matrix, total), 0)
      if (!hasTotal) error += 0.002 * (total - anchor) ** 2
      if (error < best.error) best = { home, away, error }
    }
  }
  return { home: best.home, away: best.away, source }
}

function cornersMean(input: MarketInput): { mean: number; fromMarket: boolean } {
  const corners = input.corners
  if (!corners) return { mean: BASE_CORNERS, fromMarket: false }
  let over: number | null = null
  if (corners.over && corners.under) [over] = fairProbabilities([corners.over, corners.under])
  else if (corners.over) over = Math.min(0.95, 1 / (corners.over * SINGLE_PRICE_MARGIN))
  else if (corners.under) over = 1 - Math.min(0.95, 1 / (corners.under * SINGLE_PRICE_MARGIN))
  if (over === null) return { mean: BASE_CORNERS, fromMarket: false }
  let low = 3
  let high = 20
  for (let i = 0; i < 50; i += 1) {
    const mid = (low + high) / 2
    if (poissonOver(mid, corners.line) < over) low = mid
    else high = mid
  }
  return { mean: (low + high) / 2, fromMarket: true }
}

function footballPrediction(input: MarketInput, home: string, away: string): MatchPrediction {
  const fit = fitFootball(input)
  const matrix = scoreMatrix(fit.home, fit.away)
  const pHome = sumMatrix(matrix, (i, j) => i > j)
  const pDraw = sumMatrix(matrix, (i, j) => i === j)
  const pAway = sumMatrix(matrix, (i, j) => i < j)
  // Con 1X2 real se muestran exactamente las probabilidades del mercado.
  const market =
    input.moneyline?.draw && input.moneyline.home > 1 && input.moneyline.away > 1
      ? fairProbabilities([input.moneyline.home, input.moneyline.draw, input.moneyline.away])
      : [pHome, pDraw, pAway]
  const [oHome, oDraw, oAway] = market

  const option = (key: string, label: string, probability: number, marketName: Market, line: string, selection: string): MarketOption => ({
    key,
    label,
    probability,
    market: marketName,
    line,
    selection,
  })

  // 1er tiempo y segundo tiempo como Poisson independientes.
  const h1 = scoreMatrix(fit.home * FIRST_HALF_SHARE, fit.away * FIRST_HALF_SHARE, 7)
  const h2 = scoreMatrix(fit.home * (1 - FIRST_HALF_SHARE), fit.away * (1 - FIRST_HALF_SHARE), 7)
  const sign = (a: number, b: number) => (a > b ? 1 : a < b ? 2 : 0)
  const htft = new Map<string, number>()
  h1.forEach((row, i1) => row.forEach((p1, j1) => {
    h2.forEach((row2, i2) => row2.forEach((p2, j2) => {
      const key = `${sign(i1, j1)}/${sign(i1 + i2, j1 + j2)}`
      htft.set(key, (htft.get(key) ?? 0) + p1 * p2)
    }))
  }))
  const sideName = (value: number) => (value === 1 ? home : value === 2 ? away : 'Empate')
  const htHome = sumMatrix(h1, (i, j) => i > j)
  const htDraw = sumMatrix(h1, (i, j) => i === j)
  const htAway = sumMatrix(h1, (i, j) => i < j)

  const resultado: MarketGroup = {
    id: 'resultado',
    title: 'Resultado',
    cards: [
      card('ganador', 'Ganador', [
        option('1x2-1', home, oHome, 'Gana', 'ML', home),
        option('1x2-x', 'Empate', oDraw, 'Gana', 'ML', 'Empate'),
        option('1x2-2', away, oAway, 'Gana', 'ML', away),
      ]),
      card('doble', 'Doble oportunidad', [
        option('dc-1x', `${home} o empate`, oHome + oDraw, 'Gana o Empata', 'Doble oportunidad', home),
        option('dc-x2', `${away} o empate`, oAway + oDraw, 'Gana o Empata', 'Doble oportunidad', away),
        option('dc-12', `${home} o ${away}`, oHome + oAway, 'Sin empate', '12', 'Local o visitante'),
      ]),
      card('ganador-1t', 'Ganador 1er tiempo', [
        option('ht-1', home, htHome, 'Ganador 1er tiempo', '1er tiempo', home),
        option('ht-x', 'Empate', htDraw, 'Ganador 1er tiempo', '1er tiempo', 'Empate'),
        option('ht-2', away, htAway, 'Ganador 1er tiempo', '1er tiempo', away),
      ]),
      card(
        'descanso-final',
        'Descanso/Final',
        [...htft.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([key, probability]) => {
            const [ht, ft] = key.split('/').map(Number)
            const text = `${sideName(ht)} / ${sideName(ft)}`
            return option(`htft-${key}`, text, probability, 'Descanso/Final', 'Descanso/Final', text)
          }),
      ),
    ],
  }

  const total = (line: number) => sumMatrix(matrix, (i, j) => i + j > line)
  const btts = sumMatrix(matrix, (i, j) => i > 0 && j > 0)
  const noGoal = matrix[0][0]
  const lambda = fit.home + fit.away
  const goles: MarketGroup = {
    id: 'goles',
    title: 'Goles',
    cards: [
      ...[1.5, 2.5, 3.5, 4.5].map((line) =>
        card(`goles-${line}`, `Más/Menos ${line}`, [
          option(`o${line}`, `Más de ${line}`, total(line), 'Goles', `Más de ${line}`, 'Total del partido'),
          option(`u${line}`, `Menos de ${line}`, 1 - total(line), 'Goles', `Menos de ${line}`, 'Total del partido'),
        ]),
      ),
      card('ambos', 'Ambos equipos marcan', [
        option('btts-si', 'Sí', btts, 'Ambos Marcan', 'Sí', 'Ambos equipos'),
        option('btts-no', 'No', 1 - btts, 'Ambos Marcan', 'No', 'Ambos equipos'),
      ]),
      card('primero', 'Equipo que marca primero', [
        option('fg-1', home, (fit.home / lambda) * (1 - noGoal), 'Marca primero', 'Primer gol', home),
        option('fg-0', 'Ningún gol', noGoal, 'Marca primero', 'Primer gol', 'Ningún gol'),
        option('fg-2', away, (fit.away / lambda) * (1 - noGoal), 'Marca primero', 'Primer gol', away),
      ]),
    ],
  }

  const scores: MarketOption[] = []
  for (let i = 0; i <= 5; i += 1) {
    for (let j = 0; j <= 5; j += 1) {
      scores.push(option(`cs-${i}-${j}`, `${i} - ${j}`, matrix[i][j], 'Marcador exacto', 'Marcador final', `${i}-${j}`))
    }
  }
  const topScores = scores.sort((a, b) => b.probability - a.probability).slice(0, 12)
  const marcador: MarketGroup = {
    id: 'marcador',
    title: 'Marcador final',
    cards: [card('exacto', 'Marcador exacto', topScores, `${home} – ${away}, ordenados por probabilidad`)],
  }

  const cornerModel = cornersMean(input)
  const mean = cornerModel.mean
  const cornerLines = [9, 10.5]
  if (input.corners && !cornerLines.includes(input.corners.line)) cornerLines.push(input.corners.line)
  const corners: MarketGroup = {
    id: 'corners',
    title: 'Córners',
    cards: cornerLines.map((line) => {
      const over = poissonOver(mean, line)
      const exact = Number.isInteger(line) ? poissonExactly(mean, line) : 0
      const options = [
        option(`c-o${line}`, `Más de ${formatLine(line)}`, over, 'Tiros de Esquina', `Más de ${formatLine(line)}`, 'Total del partido'),
        ...(Number.isInteger(line)
          ? [option(`c-e${line}`, `Igual (${line})`, exact, 'Tiros de Esquina', `Exactamente ${line}`, 'Total del partido')]
          : []),
        option(`c-u${line}`, `Menos de ${formatLine(line)}`, 1 - over - exact, 'Tiros de Esquina', `Menos de ${formatLine(line)}`, 'Total del partido'),
      ]
      return card(`corners-${line}`, `Más/Menos ${formatLine(line)}`, options)
    }),
  }

  return {
    source: fit.source,
    outcome: { home: oHome, draw: oDraw, away: oAway },
    groups: [resultado, goles, marcador, corners],
    expectedGoals: { home: fit.home, away: fit.away },
    corners: cornerModel,
  }
}

/* ------------------------------------------------------------------ */
/* Baloncesto y tenis                                                  */
/* ------------------------------------------------------------------ */

function twoWayHome(input: MarketInput, base: number): { home: number; source: ModelSource } {
  if (input.moneyline && input.moneyline.home > 1 && input.moneyline.away > 1) {
    return { home: fairProbabilities([input.moneyline.home, input.moneyline.away])[0], source: 'mercado' }
  }
  if (input.favorite && input.favorite.odds > 1) {
    const fav = Math.min(0.97, 1 / (input.favorite.odds * SINGLE_PRICE_MARGIN))
    return { home: input.favorite.side === 'home' ? fav : 1 - fav, source: 'parcial' }
  }
  if (typeof input.researchHomeWin === 'number' && input.researchHomeWin > 0 && input.researchHomeWin < 1) {
    return { home: input.researchHomeWin, source: 'estadistica' }
  }
  return { home: base, source: 'base' }
}

function basketballPrediction(input: MarketInput, home: string, away: string): MatchPrediction {
  const winner = twoWayHome(input, BASE_NBA_HOME)
  let source = winner.source
  // Margen esperado del local: del hándicap si existe; si no, del moneyline.
  let margin = NBA_MARGIN_SD * normalQuantile(winner.home)
  if (input.spread && input.spread.homeOdds > 1 && input.spread.awayOdds > 1) {
    const [cover] = fairProbabilities([input.spread.homeOdds, input.spread.awayOdds])
    margin = -input.spread.homeLine + NBA_MARGIN_SD * normalQuantile(cover)
    if (source === 'base') source = 'parcial'
  }
  const option = (key: string, label: string, probability: number, market: Market, line: string, selection: string): MarketOption => ({
    key,
    label,
    probability,
    market,
    line,
    selection,
  })
  const cards: MarketCard[] = []
  const signed = (value: number) => (value > 0 ? `+${value}` : String(value))
  if (input.spread) {
    const homeLine = input.spread.homeLine
    const lines = [homeLine - 5, homeLine, homeLine + 5]
    for (const line of lines) {
      const homeCover = 1 - normalCdf((-line - margin) / NBA_MARGIN_SD)
      cards.push(
        card(`handicap-${line}`, `Hándicap ${home} ${signed(line)}`, [
          option(`hc-h${line}`, `${home} ${signed(line)}`, homeCover, 'Hándicap', signed(line), home),
          option(`hc-a${line}`, `${away} ${signed(-line)}`, 1 - homeCover, 'Hándicap', signed(-line), away),
        ]),
      )
    }
  }
  const puntos: MarketCard[] = []
  if (input.total && input.total.over > 1 && input.total.under > 1) {
    const [over] = fairProbabilities([input.total.over, input.total.under])
    const mean = input.total.line + NBA_TOTAL_SD * normalQuantile(over)
    for (const line of [input.total.line - 6, input.total.line, input.total.line + 6]) {
      const pOver = 1 - normalCdf((line - mean) / NBA_TOTAL_SD)
      puntos.push(
        card(`puntos-${line}`, `Más/Menos ${line}`, [
          option(`p-o${line}`, `Más de ${line}`, pOver, 'Puntos totales', `Más de ${line}`, 'Total del partido'),
          option(`p-u${line}`, `Menos de ${line}`, 1 - pOver, 'Puntos totales', `Menos de ${line}`, 'Total del partido'),
        ]),
      )
    }
  }
  return {
    source,
    outcome: { home: winner.home, draw: null, away: 1 - winner.home },
    groups: [
      {
        id: 'resultado',
        title: 'Resultado',
        cards: [
          card('ganador', 'Ganador (incluye prórroga)', [
            option('ml-1', home, winner.home, 'Gana', 'ML', home),
            option('ml-2', away, 1 - winner.home, 'Gana', 'ML', away),
          ]),
          ...cards,
        ],
      },
      ...(puntos.length > 0 ? [{ id: 'puntos' as const, title: 'Puntos', cards: puntos }] : []),
    ],
  }
}

function tennisPrediction(input: MarketInput, home: string, away: string): MatchPrediction {
  const winner = twoWayHome(input, 0.5)
  return {
    source: winner.source,
    outcome: { home: winner.home, draw: null, away: 1 - winner.home },
    groups: [
      {
        id: 'resultado',
        title: 'Resultado',
        cards: [
          card('ganador', 'Ganador del partido', [
            { key: 'ml-1', label: home, probability: winner.home, market: 'Gana', line: 'ML', selection: home },
            { key: 'ml-2', label: away, probability: 1 - winner.home, market: 'Gana', line: 'ML', selection: away },
          ]),
        ],
      },
    ],
  }
}

export function buildPrediction(input: MarketInput, home: string, away: string): MatchPrediction {
  if (input.sport === 'futbol') return footballPrediction(input, home, away)
  if (input.sport === 'baloncesto') return basketballPrediction(input, home, away)
  return tennisPrediction(input, home, away)
}

export const MODEL_SOURCE_TEXT: Record<ModelSource, string> = {
  mercado: 'Probabilidades ajustadas a las cuotas reales del mercado (sin margen de la casa).',
  parcial: 'Probabilidades ajustadas a las cuotas reales disponibles (mercado incompleto): tómalas como referencia.',
  estadistica:
    'Sin cuotas de este partido: probabilidades estimadas con la investigación previa (forma de los últimos 5, goles a favor y en contra, tabla y H2H). Ajusta las cuotas con las de tu casa.',
  base: 'Sin cuotas de este partido: modelo base con promedios de referencia. No es un pronóstico del partido; ajusta las cuotas con las de tu casa.',
}
