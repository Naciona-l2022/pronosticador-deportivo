import type { FormResult, LegResearch, ParleyLeg, Sport } from '../types'
import type { FormGame, HeadToHeadGame, MatchDetail, StandingRow } from '../services/matchDetailService'
import { sameTeamName } from './parleySettlement'
import { normalizeText } from './format'

/**
 * Motor de investigación previa al partido ("ficha de investigación").
 *
 * Reúne datos REALES (ESPN: últimos 5, tabla y H2H; API-Sports: forma,
 * promedios de la temporada y H2H) y los convierte en:
 * - goles esperados (fútbol) o probabilidad de victoria local (NBA) para el
 *   modelo, en lugar del promedio genérico cuando no hay cuotas;
 * - una puntuación de cada mercado candidato (Gana, Doble oportunidad, Ambos
 *   Marcan, Más/Menos 1.5 y 2.5) para sugerir el pick con más respaldo;
 * - un resumen corto y legible del porqué.
 *
 * Nada se inventa: si una fuente no trae un dato, queda null y no se usa.
 */

export type ResearchSource = 'ESPN' | 'API-Sports'

export interface TeamResearch {
  name: string
  /** Últimos resultados (V/E/D), del más antiguo al más reciente (máx. 5). */
  form: FormResult[]
  /** Partidos recientes con marcador conocido. */
  games: number
  /** Promedio de goles (o puntos) a favor / en contra en esos partidos. */
  goalsFor: number | null
  goalsAgainst: number | null
  /** % de esos partidos con más de 1.5 / 2.5 goles y con ambos marcando (0–1). */
  over15: number | null
  over25: number | null
  btts: number | null
  /** % de partidos sin perder (V o E). */
  notLose: number | null
  /** Tabla. */
  rank: number | null
  points: number | null
  played: number | null
  goalDiffPerGame: number | null
  /** % de victorias de la temporada (NBA o tabla con récord), 0–1. */
  winPct: number | null
  streak: number | null
  /** Promedios de la temporada (API-Sports). */
  seasonGoalsFor: number | null
  seasonGoalsAgainst: number | null
  seasonPlayed: number | null
}

export interface HeadToHeadResearch {
  games: number
  /** Victorias del local y del visitante de ESTE partido, y empates. */
  homeWins: number
  draws: number
  awayWins: number
  avgGoals: number
  btts: number
  over25: number
}

export interface MatchResearch {
  sport: Sport
  home: TeamResearch
  away: TeamResearch
  h2h: HeadToHeadResearch | null
  tableTitle: string | null
  sources: ResearchSource[]
  /** Probabilidades 1X2 que publica API-Sports (referencia, 0–1). */
  apiPercent: { home: number; draw: number; away: number } | null
  fetchedAt: number
}

/** Respuesta compacta del Worker en /api/odds/apisports/research. */
export interface ApiSportsResearchPayload {
  fixture: string
  home: ApiSportsTeamPayload
  away: ApiSportsTeamPayload
  h2h: { date: string; home: string; away: string; homeGoals: number; awayGoals: number }[]
  percent: { home: number; draw: number; away: number } | null
}

export interface ApiSportsTeamPayload {
  name: string
  /** Forma de la temporada (W/D/L), del más antiguo al más reciente. */
  form: string
  last5: { goalsFor: number | null; goalsAgainst: number | null; games: number | null }
  season: {
    played: number | null
    goalsForAvg: number | null
    goalsAgainstAvg: number | null
  }
}

/* ------------------------------------------------------------------ */
/* Construcción de la investigación                                     */
/* ------------------------------------------------------------------ */

const FORM_MAP: Record<FormGame['result'], FormResult> = { G: 'V', E: 'E', P: 'D' }

function emptyTeam(name: string): TeamResearch {
  return {
    name,
    form: [],
    games: 0,
    goalsFor: null,
    goalsAgainst: null,
    over15: null,
    over25: null,
    btts: null,
    notLose: null,
    rank: null,
    points: null,
    played: null,
    goalDiffPerGame: null,
    winPct: null,
    streak: null,
    seasonGoalsFor: null,
    seasonGoalsAgainst: null,
    seasonPlayed: null,
  }
}

function share(values: boolean[]): number | null {
  return values.length > 0 ? values.filter(Boolean).length / values.length : null
}

function average(values: number[]): number | null {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

/** Récord "17-9" o "10-4-1" → % de victorias. */
function recordWinPct(record: string | null | undefined): number | null {
  const parts = /^(\d+)-(\d+)(?:-(\d+))?$/.exec(record?.trim() ?? '')
  if (!parts) return null
  const wins = Number(parts[1])
  const total = wins + Number(parts[2]) + Number(parts[3] ?? 0)
  return total > 0 ? wins / total : null
}

export function teamFromForm(name: string, games: FormGame[], standing: StandingRow | null, record: string | null = null): TeamResearch {
  const team = emptyTeam(name)
  const recent = games.slice(-5)
  team.form = recent.map((game) => FORM_MAP[game.result])
  const scored = recent.filter(
    (game): game is FormGame & { goalsFor: number; goalsAgainst: number } => game.goalsFor !== null && game.goalsAgainst !== null,
  )
  team.games = scored.length
  team.goalsFor = average(scored.map((game) => game.goalsFor))
  team.goalsAgainst = average(scored.map((game) => game.goalsAgainst))
  team.over15 = share(scored.map((game) => game.goalsFor + game.goalsAgainst > 1.5))
  team.over25 = share(scored.map((game) => game.goalsFor + game.goalsAgainst > 2.5))
  team.btts = share(scored.map((game) => game.goalsFor > 0 && game.goalsAgainst > 0))
  team.notLose = share(team.form.map((result) => result !== 'D'))
  if (standing) {
    team.rank = standing.rank
    team.points = standing.points
    team.played = standing.played
    team.goalDiffPerGame =
      standing.goalDiff !== null && standing.goalDiff !== undefined && standing.played ? standing.goalDiff / standing.played : null
    team.winPct =
      standing.winPercent ??
      (standing.wins !== null && standing.wins !== undefined && standing.losses !== null && standing.losses !== undefined
        ? (() => {
            const total = standing.wins + standing.losses + (standing.ties ?? 0)
            return total > 0 ? standing.wins / total : null
          })()
        : recordWinPct(standing.record))
    team.streak = standing.streak ?? null
  }
  if (team.winPct === null) team.winPct = recordWinPct(record)
  return team
}

/** H2H orientado al local / visitante de ESTE partido. */
export function headToHead(games: HeadToHeadGame[], home: string, away: string): HeadToHeadResearch | null {
  const oriented = games
    .map((game) => {
      if (sameTeamName(game.home, home) || sameTeamName(game.away, away)) {
        return { home: game.homeScore, away: game.awayScore }
      }
      if (sameTeamName(game.home, away) || sameTeamName(game.away, home)) {
        return { home: game.awayScore, away: game.homeScore }
      }
      return null
    })
    .filter((game): game is { home: number; away: number } => game !== null)
  if (oriented.length === 0) return null
  return {
    games: oriented.length,
    homeWins: oriented.filter((game) => game.home > game.away).length,
    draws: oriented.filter((game) => game.home === game.away).length,
    awayWins: oriented.filter((game) => game.home < game.away).length,
    avgGoals: oriented.reduce((sum, game) => sum + game.home + game.away, 0) / oriented.length,
    btts: oriented.filter((game) => game.home > 0 && game.away > 0).length / oriented.length,
    over25: oriented.filter((game) => game.home + game.away > 2.5).length / oriented.length,
  }
}

/** Investigación con la ficha de ESPN (sin consultas extra). Null si ESPN no trae datos. */
export function researchFromDetail(
  sport: Sport,
  home: string,
  away: string,
  detail: MatchDetail | null,
  now = Date.now(),
): MatchResearch | null {
  const research = partialResearchFromDetail(sport, home, away, detail, now)
  return research && hasResearchData(research) ? research : null
}

/**
 * Lo que ESPN aporte (tabla, H2H, forma), aunque no alcance por sí solo:
 * API-Sports puede completarlo. Null si ESPN no tiene el partido.
 */
export function partialResearchFromDetail(
  sport: Sport,
  home: string,
  away: string,
  detail: MatchDetail | null,
  now = Date.now(),
): MatchResearch | null {
  if (!detail || detail.state !== 'ok' || sport === 'tenis') return null
  return {
    sport,
    home: teamFromForm(home, detail.form.home, detail.standings.home, detail.records.home),
    away: teamFromForm(away, detail.form.away, detail.standings.away, detail.records.away),
    h2h: headToHead(detail.h2h ?? [], home, away),
    tableTitle: detail.standings.title,
    sources: ['ESPN'],
    apiPercent: null,
    fetchedAt: now,
  }
}

function formLetters(text: string): FormResult[] {
  return text
    .toUpperCase()
    .replace(/[^WDL]/g, '')
    .split('')
    .slice(-5)
    .map((letter) => (letter === 'W' ? 'V' : letter === 'D' ? 'E' : 'D'))
}

function mergeTeam(team: TeamResearch, payload: ApiSportsTeamPayload): TeamResearch {
  const next = { ...team }
  if (next.form.length === 0) {
    next.form = formLetters(payload.form)
    next.notLose = share(next.form.map((result) => result !== 'D'))
  }
  const games = payload.last5.games ?? 5
  if (next.games === 0 && payload.last5.goalsFor !== null && payload.last5.goalsAgainst !== null && games > 0) {
    next.games = games
    next.goalsFor = payload.last5.goalsFor / games
    next.goalsAgainst = payload.last5.goalsAgainst / games
  }
  next.seasonGoalsFor = payload.season.goalsForAvg
  next.seasonGoalsAgainst = payload.season.goalsAgainstAvg
  next.seasonPlayed = payload.season.played
  return next
}

/** Suma lo que aporta API-Sports (forma, promedios de temporada, H2H, % 1X2). */
export function mergeApiSportsResearch(
  base: MatchResearch | null,
  payload: ApiSportsResearchPayload,
  sport: Sport,
  home: string,
  away: string,
  now = Date.now(),
): MatchResearch | null {
  const start: MatchResearch = base ?? {
    sport,
    home: emptyTeam(home),
    away: emptyTeam(away),
    h2h: null,
    tableTitle: null,
    sources: [],
    apiPercent: null,
    fetchedAt: now,
  }
  // API-Sports puede tener local / visitante al revés que la app.
  const swapped = sameTeamName(payload.home.name, away) && sameTeamName(payload.away.name, home)
  const homePayload = swapped ? payload.away : payload.home
  const awayPayload = swapped ? payload.home : payload.away
  const merged: MatchResearch = {
    ...start,
    home: mergeTeam(start.home, homePayload),
    away: mergeTeam(start.away, awayPayload),
    h2h:
      start.h2h ??
      headToHead(
        payload.h2h.map((game) => ({ date: game.date, home: game.home, away: game.away, homeScore: game.homeGoals, awayScore: game.awayGoals })),
        home,
        away,
      ),
    apiPercent: payload.percent
      ? swapped
        ? { home: payload.percent.away, draw: payload.percent.draw, away: payload.percent.home }
        : payload.percent
      : null,
    sources: start.sources.includes('API-Sports') ? start.sources : [...start.sources, 'API-Sports'],
    fetchedAt: now,
  }
  return hasResearchData(merged) ? merged : null
}

/** Hay datos suficientes para que la investigación cambie el pronóstico. */
export function hasResearchData(research: MatchResearch): boolean {
  const { home, away } = research
  if (research.sport === 'baloncesto') {
    return (home.winPct !== null || home.form.length >= 3) && (away.winPct !== null || away.form.length >= 3)
  }
  if (research.sport === 'futbol') {
    const goals = (team: TeamResearch) => team.games >= 3 || team.seasonGoalsFor !== null
    return goals(home) && goals(away)
  }
  return false
}

/* ------------------------------------------------------------------ */
/* Del dato a la probabilidad                                          */
/* ------------------------------------------------------------------ */

/** Promedio de goles por equipo y partido de referencia (ligas europeas). */
const LEAGUE_GOALS = 1.3
const HOME_GOALS = 1.45
const AWAY_GOALS = 1.15
/** Peso del promedio de referencia (partidos "virtuales") para no sobrerreaccionar a 5 partidos. */
const PRIOR_GAMES = 5
/** Tope del total esperado: el modelo multiplicativo exagera con muestras cortas. */
const MAX_TOTAL_GOALS = 4.4

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function blend(recent: number | null, recentGames: number, season: number | null, seasonGames: number | null): number {
  let total = LEAGUE_GOALS * PRIOR_GAMES
  let weight = PRIOR_GAMES
  if (recent !== null && recentGames > 0) {
    total += recent * recentGames
    weight += recentGames
  }
  if (season !== null) {
    const games = Math.min(seasonGames ?? 6, 10) * 0.6
    total += season * games
    weight += games
  }
  return total / weight
}

/** Goles esperados (local, visitante) del partido según la investigación. */
export function researchExpectedGoals(research: MatchResearch | null): { home: number; away: number } | null {
  if (!research || research.sport !== 'futbol' || !hasResearchData(research)) return null
  const { home, away } = research
  const attackHome = blend(home.goalsFor, home.games, home.seasonGoalsFor, home.seasonPlayed)
  const defenseHome = blend(home.goalsAgainst, home.games, home.seasonGoalsAgainst, home.seasonPlayed)
  const attackAway = blend(away.goalsFor, away.games, away.seasonGoalsFor, away.seasonPlayed)
  const defenseAway = blend(away.goalsAgainst, away.games, away.seasonGoalsAgainst, away.seasonPlayed)
  let lambdaHome = HOME_GOALS * (attackHome / LEAGUE_GOALS) * (defenseAway / LEAGUE_GOALS)
  let lambdaAway = AWAY_GOALS * (attackAway / LEAGUE_GOALS) * (defenseHome / LEAGUE_GOALS)
  // Tabla: diferencia de gol por partido de la temporada.
  if (home.goalDiffPerGame !== null && away.goalDiffPerGame !== null) {
    const gap = clamp(home.goalDiffPerGame - away.goalDiffPerGame, -2, 2)
    lambdaHome *= Math.exp(0.08 * gap)
    lambdaAway *= Math.exp(-0.08 * gap)
  }
  const rawTotal = lambdaHome + lambdaAway
  if (rawTotal > MAX_TOTAL_GOALS) {
    lambdaHome *= MAX_TOTAL_GOALS / rawTotal
    lambdaAway *= MAX_TOTAL_GOALS / rawTotal
  }
  // H2H: corrige un poco el total hacia el promedio de goles de sus duelos.
  if (research.h2h && research.h2h.games >= 3) {
    const total = lambdaHome + lambdaAway
    const target = 0.8 * total + 0.2 * research.h2h.avgGoals
    lambdaHome *= target / total
    lambdaAway *= target / total
  }
  return { home: clamp(lambdaHome, 0.25, 3.6), away: clamp(lambdaAway, 0.2, 3.4) }
}

function formPoints(form: FormResult[]): number | null {
  if (form.length === 0) return null
  return form.reduce((sum, result) => sum + (result === 'V' ? 3 : result === 'E' ? 1 : 0), 0) / (3 * form.length)
}

/** Probabilidad de victoria local (NBA) según la investigación. */
export function researchHomeWin(research: MatchResearch | null): number | null {
  if (!research || research.sport !== 'baloncesto' || !hasResearchData(research)) return null
  const strength = (team: TeamResearch) => {
    const games = team.played ?? (team.winPct !== null ? 20 : team.form.length)
    const base = team.winPct ?? (team.form.length > 0 ? team.form.filter((result) => result === 'V').length / team.form.length : 0.5)
    // Se acerca al 50% con pocos partidos.
    return clamp((base * games + 0.5 * 10) / (games + 10), 0.05, 0.95)
  }
  const home = strength(research.home)
  const away = strength(research.away)
  // Log5 + ventaja de local (~+6 puntos porcentuales).
  const log5 = (home * (1 - away)) / (home * (1 - away) + away * (1 - home))
  const logit = Math.log(log5 / (1 - log5)) + 0.24
  let probability = 1 / (1 + Math.exp(-logit))
  const h2h = research.h2h
  if (h2h && h2h.games >= 2) probability = 0.9 * probability + 0.1 * (h2h.homeWins / h2h.games)
  return clamp(probability, 0.08, 0.92)
}

/* ------------------------------------------------------------------ */
/* Puntuación de mercados y explicación                                */
/* ------------------------------------------------------------------ */

/** Mercados que el motor puede sugerir. */
export const RESEARCH_MARKETS = new Set(['Gana', 'Gana o Empata', 'Ambos Marcan', 'Goles'])

function side(research: MatchResearch, selection: string): 'home' | 'away' | null {
  if (sameTeamName(selection, research.home.name)) return 'home'
  if (sameTeamName(selection, research.away.name)) return 'away'
  return null
}

function meanOf(values: (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === 'number')
  return known.length > 0 ? known.reduce((sum, value) => sum + value, 0) / known.length : null
}

/**
 * Respaldo estadístico directo de una opción (0–1): la frecuencia con la que
 * pasó en los partidos recientes y el H2H. Null si no hay datos para medirlo.
 */
export function optionEvidence(leg: Pick<ParleyLeg, 'market' | 'line' | 'selection'>, research: MatchResearch): number | null {
  const { home, away, h2h } = research
  if (leg.market === 'Goles') {
    const parts = /^(Más|Menos) de (\d+(?:\.\d+)?)$/.exec(leg.line)
    if (!parts) return null
    const line = Number(parts[2])
    const over =
      line === 1.5 ? meanOf([home.over15, away.over15]) : line === 2.5 ? meanOf([home.over25, away.over25, h2h && h2h.games >= 3 ? h2h.over25 : null]) : null
    if (over === null) return null
    return parts[1] === 'Más' ? over : 1 - over
  }
  if (leg.market === 'Ambos Marcan') {
    const yes = meanOf([home.btts, away.btts, h2h && h2h.games >= 3 ? h2h.btts : null])
    if (yes === null) return null
    return leg.line === 'Sí' ? yes : 1 - yes
  }
  const team = side(research, leg.selection)
  if (!team) return null
  const own = team === 'home' ? home : away
  const rival = team === 'home' ? away : home
  if (leg.market === 'Gana') {
    const ownPoints = formPoints(own.form)
    const rivalPoints = formPoints(rival.form)
    if (ownPoints === null || rivalPoints === null) {
      return own.winPct !== null && rival.winPct !== null ? clamp(0.5 + (own.winPct - rival.winPct) / 2, 0, 1) : null
    }
    return clamp(0.5 + (ownPoints - rivalPoints) / 2, 0, 1)
  }
  if (leg.market === 'Gana o Empata') {
    const rivalWins = rival.form.length > 0 ? rival.form.filter((result) => result === 'V').length / rival.form.length : null
    return meanOf([own.notLose, rivalWins === null ? null : 1 - rivalWins])
  }
  return null
}

export interface ScoredOption {
  leg: ParleyLeg
  /** Probabilidad del modelo con la investigación (0–1). */
  probability: number
  evidence: number | null
  score: number
}

/** Rango de probabilidad en que una sugerencia aporta (ni obvia ni improbable). */
const PICK_MIN = 0.52
const PICK_MAX = 0.85
/** Por debajo de esta probabilidad de victoria directa, el cruce se trata como parejo. */
export const TIGHT_WIN_PROBABILITY = 0.55

/** Probabilidades 1X2 (o sin empate) del partido. */
export interface MatchOutcome {
  home: number
  draw: number | null
  away: number
}

export type TightReason = 'probabilidad' | 'empates' | 'irregular' | null

/**
 * Cruce parejo o difícil: ningún lado llega al 55% de victoria directa, hay
 * empates frecuentes (racha o H2H) o ambas rachas son irregulares. En esos
 * partidos no se fuerza "Gana ML": se prefieren Doble oportunidad, Ambos
 * Marcan o Más/Menos goles.
 */
export function tightMatchReason(outcome: MatchOutcome | null, research: MatchResearch | null): TightReason {
  const top = outcome ? Math.max(outcome.home, outcome.away) : null
  if (top !== null && top < TIGHT_WIN_PROBABILITY) return 'probabilidad'
  if (!research || research.sport !== 'futbol') return null
  const count = (team: TeamResearch, result: FormResult) => team.form.filter((item) => item === result).length
  const draws = count(research.home, 'E') + count(research.away, 'E')
  const h2h = research.h2h
  if (draws >= 4 || (h2h && h2h.games >= 3 && h2h.draws / h2h.games >= 0.4)) return 'empates'
  // Racha irregular: alterna victorias y derrotas (≥2 de cada una en 5).
  const irregular = (team: TeamResearch) => team.form.length >= 4 && count(team, 'V') >= 2 && count(team, 'D') >= 2
  if (irregular(research.home) && irregular(research.away) && (top === null || top < 0.65)) return 'irregular'
  return null
}

export function isTightMatch(outcome: MatchOutcome | null, research: MatchResearch | null): boolean {
  return tightMatchReason(outcome, research) !== null
}

export const TIGHT_REASON_TEXT: Record<Exclude<TightReason, null>, string> = {
  probabilidad: `ningún equipo llega al ${Math.round(TIGHT_WIN_PROBABILITY * 100)}% de victoria directa`,
  empates: 'empates frecuentes en la racha o el H2H',
  irregular: 'rachas irregulares de los dos equipos',
}

/**
 * Elige el mercado con más respaldo: probabilidad del modelo (75%) y
 * frecuencia real en los últimos partidos / H2H (25%; sin investigación,
 * solo la probabilidad). Se descartan picks obvios (más de 85%, cuota
 * estimada < ~1.12) y los que no llegan al 52%. En un cruce parejo
 * (`tight`) no se elige "Gana ML" si hay otra opción válida.
 */
export function pickBestOption(
  options: { leg: ParleyLeg; probability: number }[],
  research: MatchResearch | null,
  tight = false,
): ScoredOption | null {
  const candidates = options
    .filter(({ leg }) => RESEARCH_MARKETS.has(leg.market))
    .filter(({ leg }) => leg.market !== 'Gana' || normalizeText(leg.selection) !== 'empate')
    .filter(({ leg }) => leg.market !== 'Gana' || !research || side(research, leg.selection) !== null)
    .filter(({ leg }) => leg.market !== 'Goles' || /de (1|2)\.5$/.test(leg.line))
    .map(({ leg, probability }) => {
      const evidence = research ? optionEvidence(leg, research) : null
      return { leg, probability, evidence, score: 0.75 * probability + 0.25 * (evidence ?? probability) }
    })
  const valid = (item: ScoredOption, max: number) => item.probability >= PICK_MIN && item.probability <= max
  const choose = (list: ScoredOption[]) => {
    const inRange = list.filter((item) => valid(item, PICK_MAX))
    const pool = inRange.length > 0 ? inRange : list.filter((item) => valid(item, 0.9))
    return pool.sort((a, b) => b.score - a.score || b.probability - a.probability)[0] ?? null
  }
  if (tight) {
    const withoutWinner = choose(candidates.filter((item) => item.leg.market !== 'Gana'))
    if (withoutWinner) return withoutWinner
  }
  return choose(candidates)
}

function formatRate(value: number): string {
  return `${Math.round(value * 100)}%`
}

function formatAvg(value: number | null): string {
  return value === null ? '—' : value.toFixed(1)
}

function formText(form: FormResult[]): string {
  if (form.length === 0) return 'sin racha'
  const wins = form.filter((result) => result === 'V').length
  const draws = form.filter((result) => result === 'E').length
  const losses = form.length - wins - draws
  return `${wins}V ${draws}E ${losses}D`
}

function teamGoalsText(team: TeamResearch, sport: Sport): string {
  const unit = sport === 'baloncesto' ? 'pts' : 'goles'
  if (team.goalsFor === null || team.goalsAgainst === null) {
    if (team.seasonGoalsFor !== null && team.seasonGoalsAgainst !== null) {
      return `${formatAvg(team.seasonGoalsFor)} ${unit} a favor y ${formatAvg(team.seasonGoalsAgainst)} en contra por partido (temporada)`
    }
    return ''
  }
  return `${formatAvg(team.goalsFor)} ${unit} a favor y ${formatAvg(team.goalsAgainst)} en contra por partido`
}

/** Motivo corto del pick, con los datos que lo sostienen. */
export function pickReason(leg: Pick<ParleyLeg, 'market' | 'line' | 'selection'>, research: MatchResearch): string {
  const { home, away, h2h, sport } = research
  const h2hText =
    h2h && h2h.games >= 2
      ? ` H2H (${h2h.games}): ${home.name} ${h2h.homeWins}, empates ${h2h.draws}, ${away.name} ${h2h.awayWins}; ${h2h.avgGoals.toFixed(1)} goles por duelo.`
      : ''
  if (leg.market === 'Goles' || leg.market === 'Ambos Marcan') {
    const goals = (team: TeamResearch) => {
      const text = teamGoalsText(team, sport)
      return text ? `${team.name} ${text}` : `${team.name} sin promedio de goles`
    }
    const rate =
      leg.market === 'Ambos Marcan'
        ? (() => {
            const yes = meanOf([home.btts, away.btts])
            return yes === null ? '' : ` Ambos marcaron en el ${formatRate(yes)} de sus últimos partidos.`
          })()
        : (() => {
            const line = /de (1\.5|2\.5)$/.exec(leg.line)?.[1]
            const over = line === '1.5' ? meanOf([home.over15, away.over15]) : line === '2.5' ? meanOf([home.over25, away.over25]) : null
            return over === null ? '' : ` Más de ${line} goles en el ${formatRate(over)} de sus últimos partidos.`
          })()
    return `${goals(home)}; ${goals(away)}.${rate}${h2hText}`.trim()
  }
  const team = side(research, leg.selection)
  const own = team === 'away' ? away : home
  const rival = team === 'away' ? home : away
  const table = (item: TeamResearch) => (item.rank !== null ? ` (${item.rank}.º en la tabla)` : '')
  const record = (item: TeamResearch) =>
    sport === 'baloncesto' && item.winPct !== null ? ` · ${formatRate(item.winPct)} de victorias` : ''
  const goals = teamGoalsText(own, sport)
  return `${own.name}${table(own)}: ${formText(own.form)} en sus últimos ${own.form.length || 5}${record(own)}${
    goals ? `, ${goals}` : ''
  }. ${rival.name}${table(rival)}: ${formText(rival.form)}${record(rival)}.${h2hText}`.trim()
}

/** Etiqueta del pick para el resumen ("Más de 2.5 goles", "Arsenal o empate"…). */
export function pickLabel(leg: Pick<ParleyLeg, 'market' | 'line' | 'selection'>): string {
  if (leg.market === 'Goles') return `${leg.line} goles`
  if (leg.market === 'Ambos Marcan') return `Ambos marcan: ${leg.line}`
  if (leg.market === 'Gana o Empata') return `${leg.selection} o empate`
  if (leg.market === 'Sin empate') return 'Local o visitante (sin empate)'
  if (leg.market === 'Gana') return `Gana ${leg.selection}`
  return `${leg.market} ${leg.line} ${leg.selection}`.trim()
}

/**
 * Ficha de investigación de una pata (se guarda con el parley en Firestore):
 * probabilidad, racha, promedios, H2H y motivo, siempre con datos reales.
 */
export function legResearchFor(
  leg: Pick<ParleyLeg, 'market' | 'line' | 'selection'>,
  probability: number | null,
  research: MatchResearch,
): LegResearch {
  const team = side(research, leg.selection)
  const focus = team === 'away' ? research.away : research.home
  const unit = research.sport === 'baloncesto' ? 'Puntos' : 'Goles'
  const h2h = research.h2h
  const sourceText = research.sources.join(' + ')
  const reason = pickReason(leg, research)
  const tendencias: { etiqueta: string; valor: string }[] = []
  const over25 = meanOf([research.home.over25, research.away.over25])
  const btts = meanOf([research.home.btts, research.away.btts])
  if (research.sport === 'futbol' && over25 !== null) tendencias.push({ etiqueta: 'Más de 2.5 (últimos partidos)', valor: formatRate(over25) })
  if (research.sport === 'futbol' && btts !== null) tendencias.push({ etiqueta: 'Ambos marcan (últimos partidos)', valor: formatRate(btts) })
  if (research.apiPercent) {
    tendencias.push({
      etiqueta: 'API-Sports 1X2',
      valor: `${Math.round(research.apiPercent.home * 100)}/${Math.round(research.apiPercent.draw * 100)}/${Math.round(research.apiPercent.away * 100)}%`,
    })
  }
  const line = (item: TeamResearch) => ({
    nombre: item.name,
    racha: item.form,
    golesFavor: item.goalsFor ?? item.seasonGoalsFor,
    golesContra: item.goalsAgainst ?? item.seasonGoalsAgainst,
    puesto: item.rank,
    victorias: item.winPct,
  })
  return {
    // Racha del equipo del pick; en goles / ambos marcan no hay un solo equipo.
    racha: team ? focus.form : [],
    promedioClave: {
      etiqueta: `${unit} por partido (${research.home.name} / ${research.away.name})`,
      valor: `${formatAvg(research.home.goalsFor ?? research.home.seasonGoalsFor)} / ${formatAvg(research.away.goalsFor ?? research.away.seasonGoalsFor)}`,
    },
    contexto:
      research.home.rank !== null && research.away.rank !== null
        ? `Tabla: ${research.home.name} ${research.home.rank}.º · ${research.away.name} ${research.away.rank}.º · ${research.home.name} de local`
        : `${research.home.name} de local ante ${research.away.name}`,
    conclusion: reason,
    real: true,
    fuente: sourceText,
    probabilidad: probability,
    pick: pickLabel(leg),
    equipos: { local: line(research.home), visitante: line(research.away) },
    h2h: h2h
      ? `${h2h.games} duelos: ${research.home.name} ${h2h.homeWins} · empates ${h2h.draws} · ${research.away.name} ${h2h.awayWins} · ${h2h.avgGoals.toFixed(1)} ${unit.toLowerCase()} por duelo`
      : null,
    tendencias,
    actualizado: new Date(research.fetchedAt).toISOString(),
  }
}

/** Resumen de una línea para la pata ("68% · V V E D V · 1.8–0.9 goles · motivo"). */
export function researchHeadline(research: LegResearch): string {
  const parts: string[] = []
  if (typeof research.probabilidad === 'number') parts.push(`${Math.round(research.probabilidad * 100)}% estimado`)
  if (research.racha.length > 0) parts.push(`racha ${research.racha.join(' ')}`)
  if (research.promedioClave.valor && !/—\s*\/\s*—/.test(research.promedioClave.valor)) {
    parts.push(`${research.promedioClave.valor} ${research.promedioClave.etiqueta.startsWith('Puntos') ? 'pts' : 'goles'}/partido`)
  }
  return parts.join(' · ')
}
