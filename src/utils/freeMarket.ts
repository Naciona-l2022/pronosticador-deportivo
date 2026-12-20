import type { Market, ParleyLeg, Sport } from '../types'
import { normalizeText } from './format'
import { SUPPORTED_MARKETS } from './parley'
import { parseEvent } from './matches'
import { sameTeamName } from './parleySettlement'

/**
 * Mercado libre del constructor: cualquier mercado, equipo y línea sobre un
 * partido real de la ventana (hoy/mañana). Si la API tiene esa misma
 * selección se usa su cuota real; si no, la cuota la escribe el usuario.
 * "Atajadas del Arquero" y "Tiro al Arco de Jugador" traen una cuota estimada
 * de referencia, marcada como estimada y editable. Nunca se inventan estadísticas ni jugadores.
 */

/** Partido base del mercado libre (datos reales tomados de la API). */
export interface FreeMarketEvent {
  key: string
  sport: Sport
  event: string
  home: string
  away: string
  template: ParleyLeg
}

/** Para quién es la selección: el partido completo o uno de los equipos. */
export type FreeTarget = 'partido' | 'home' | 'away'

export interface FreeMarketPick {
  market: Market
  target: FreeTarget
  line: string
  /** Solo "Tiro al Arco de Jugador": nombre escrito por el usuario. */
  player?: string
}

interface MarketSpec {
  /** A quién puede aplicar el mercado. */
  targets: FreeTarget[]
  /** Líneas disponibles según el objetivo. */
  lines: (target: FreeTarget) => string[]
  /** Requiere escribir el nombre del jugador (no se inventan nombres). */
  needsPlayer?: boolean
}

const overUnder = (points: number[]) =>
  points.flatMap((point) => [`Más de ${point.toFixed(1)}`, `Menos de ${point.toFixed(1)}`])

const MARKET_SPECS: Record<Market, MarketSpec> = {
  Gana: { targets: ['home', 'away'], lines: () => ['ML'] },
  'Gana o Empata': { targets: ['home', 'away'], lines: () => ['Doble oportunidad'] },
  'Ambos Marcan': { targets: ['partido'], lines: () => ['Sí', 'No'] },
  Goles: {
    targets: ['partido', 'home', 'away'],
    lines: (target) => overUnder(target === 'partido' ? [0.5, 1.5, 2.5, 3.5, 4.5] : [0.5, 1.5, 2.5]),
  },
  'Tiros de Esquina': {
    targets: ['partido', 'home', 'away'],
    lines: (target) => overUnder(target === 'partido' ? [7.5, 8.5, 9.5, 10.5, 11.5] : [2.5, 3.5, 4.5, 5.5, 6.5]),
  },
  Amarillas: {
    targets: ['partido', 'home', 'away'],
    lines: (target) => overUnder(target === 'partido' ? [2.5, 3.5, 4.5, 5.5] : [0.5, 1.5, 2.5]),
  },
  'Tiro al Arco de Jugador': {
    targets: ['home', 'away'],
    lines: () => ['1+ tiros al arco', '2+ tiros al arco', '3+ tiros al arco'],
    needsPlayer: true,
  },
  'Atajadas del Arquero': {
    targets: ['home', 'away'],
    lines: () => ['2+ atajadas', '3+ atajadas', '4+ atajadas'],
  },
  // Solo desde la ficha del partido (no aparecen en «Mercado libre»).
  'Sin empate': { targets: ['partido'], lines: () => ['12'] },
  'Ganador 1er tiempo': { targets: ['home', 'away', 'partido'], lines: () => ['1er tiempo'] },
  'Descanso/Final': { targets: ['partido'], lines: () => [] },
  'Marcador exacto': { targets: ['partido'], lines: () => [] },
  'Marca primero': { targets: ['home', 'away', 'partido'], lines: () => ['Primer gol'] },
  'Puntos totales': { targets: ['partido'], lines: () => [] },
  'Hándicap': { targets: ['home', 'away'], lines: () => [] },
}

/**
 * Cuotas estimadas de referencia para mercados que la API no entrega
 * (Atajadas del Arquero, Tiro al Arco de Jugador y Amarillas del partido).
 * Son promedios típicos de mercado: se muestran como estimadas y el usuario
 * las puede editar; nunca pasan por cuota real.
 */
export const ESTIMATED_ODDS: Partial<Record<Market, Record<string, number>>> = {
  // Amarillas del partido completo (no por equipo).
  Amarillas: {
    'Más de 2.5': 1.3,
    'Menos de 2.5': 3.3,
    'Más de 3.5': 1.65,
    'Menos de 3.5': 2.15,
    'Más de 4.5': 2.3,
    'Menos de 4.5': 1.55,
    'Más de 5.5': 3.4,
    'Menos de 5.5': 1.28,
  },
  'Atajadas del Arquero': { '2+ atajadas': 1.3, '3+ atajadas': 1.75, '4+ atajadas': 2.5 },
  'Tiro al Arco de Jugador': { '1+ tiros al arco': 1.45, '2+ tiros al arco': 2.6, '3+ tiros al arco': 4.5 },
}

/** Mercados de fútbol: todos. Baloncesto y tenis: solo ganador. */
export function freeMarketsFor(sport: Sport): Market[] {
  return sport === 'futbol' ? SUPPORTED_MARKETS : ['Gana']
}

export function freeTargets(market: Market): FreeTarget[] {
  return MARKET_SPECS[market].targets
}

export function freeLines(market: Market, target: FreeTarget): string[] {
  return MARKET_SPECS[market].lines(target)
}

export function needsPlayer(market: Market): boolean {
  return Boolean(MARKET_SPECS[market].needsPlayer)
}

/** Partidos distintos (con equipos identificables) de las selecciones reales. */
export function freeMarketEvents(selections: ParleyLeg[]): FreeMarketEvent[] {
  const events = new Map<string, FreeMarketEvent>()
  for (const selection of selections) {
    const sides = parseEvent(selection.event)
    if (!sides || !selection.inicio) continue
    const key = `${selection.sport}|${normalizeText(selection.event)}|${selection.inicio}`
    if (!events.has(key)) {
      events.set(key, {
        key,
        sport: selection.sport,
        event: selection.event,
        home: sides.home,
        away: sides.away,
        template: selection,
      })
    }
  }
  return [...events.values()].sort(
    (a, b) => Date.parse(a.template.inicio ?? '') - Date.parse(b.template.inicio ?? ''),
  )
}

/** Texto de la selección, en el formato que entiende la liquidación automática. */
function selectionText(event: FreeMarketEvent, pick: FreeMarketPick): string {
  const team = pick.target === 'home' ? event.home : pick.target === 'away' ? event.away : null
  switch (pick.market) {
    case 'Ambos Marcan':
      return 'Ambos equipos'
    case 'Atajadas del Arquero':
      return `Arquero de ${team ?? event.home}`
    case 'Tiro al Arco de Jugador':
      return `${pick.player?.trim() || 'Jugador'} (${team ?? event.home})`
    default:
      return team ?? 'Total del partido'
  }
}

function sameSelection(api: ParleyLeg, text: string, pick: FreeMarketPick): boolean {
  if (api.market !== pick.market) return false
  if (normalizeText(api.line) !== normalizeText(pick.line) && pick.market !== 'Gana o Empata') return false
  const a = normalizeText(api.selection)
  const b = normalizeText(text)
  return a === b || (pick.target !== 'partido' && sameTeamName(api.selection, text))
}

/**
 * Pata del mercado libre. Con la misma selección en la API devuelve la pata
 * real (cuota real). Si no, una pata de cuota manual: Atajadas y Tiro al Arco
 * traen una cuota estimada editable; el resto queda sin cuota para escribirla.
 */
export function buildFreeLeg(
  event: FreeMarketEvent,
  pick: FreeMarketPick,
  apiSelections: ParleyLeg[],
): ParleyLeg {
  const text = selectionText(event, pick)
  const real = apiSelections.find(
    (api) =>
      api.esDatoReal &&
      normalizeText(api.event) === normalizeText(event.event) &&
      api.inicio === event.template.inicio &&
      sameSelection(api, text, pick),
  )
  if (real) return real

  // Las amarillas de referencia son del partido completo, no de un equipo.
  const estimate =
    pick.market === 'Amarillas' && pick.target !== 'partido' ? undefined : ESTIMATED_ODDS[pick.market]?.[pick.line]
  const base = event.template
  return {
    id: `libre-${normalizeText(`${event.key}-${pick.market}-${text}-${pick.line}`).replace(/[^a-z0-9]+/g, '-')}`,
    sport: base.sport,
    competition: base.competition,
    event: event.event,
    market: pick.market,
    line: pick.line,
    selection: text,
    odds: estimate ?? 0,
    investigacion: null,
    inicio: base.inicio,
    eventoId: base.eventoId,
    ligaKey: base.ligaKey,
    escudos: base.escudos,
    consenso: null,
    esDatoReal: false,
    fuenteDato: estimate ? 'Cuota estimada' : 'Cuota manual',
    cuotaManual: true,
    ...(estimate ? { cuotaEstimada: true } : {}),
  }
}

/** Partido escrito por el usuario cuando la API y la agenda no traen partidos. */
export interface ManualMatchInput {
  sport: Sport
  home: string
  away: string
  /** Día del partido (YYYY-MM-DD, hora de Colombia). */
  dateKey: string
  /** Hora local de Colombia, HH:MM. */
  time: string
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

/** Motivo por el que el partido manual no está completo, o null si sirve. */
export function manualMatchProblem(input: ManualMatchInput): string | null {
  const home = input.home.trim()
  const away = input.away.trim()
  if (home.length < 2 || away.length < 2) return 'Escribe los dos equipos'
  if (normalizeText(home) === normalizeText(away)) return 'Los equipos deben ser distintos'
  if (!TIME_PATTERN.test(input.time)) return 'Escribe la hora (HH:MM)'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)) return 'Elige el día'
  return null
}

/**
 * Convierte el partido escrito por el usuario en un partido del mercado
 * libre. Solo usa lo que el usuario escribió: equipos, día y hora (Colombia).
 * Sin estadísticas ni cuotas: la cuota se escribe en el ticket.
 */
export function manualMatchEvent(input: ManualMatchInput): FreeMarketEvent | null {
  if (manualMatchProblem(input)) return null
  const home = input.home.trim().replace(/\s+/g, ' ')
  const away = input.away.trim().replace(/\s+/g, ' ')
  const [hours, minutes] = input.time.split(':').map(Number)
  // Medianoche de Colombia (UTC-5, sin horario de verano) + hora escrita.
  const start = Date.parse(`${input.dateKey}T00:00:00Z`) + 5 * 60 * 60 * 1000 + (hours * 60 + minutes) * 60 * 1000
  const inicio = new Date(start).toISOString()
  const event = `${home} vs ${away}`
  const key = `manual|${input.sport}|${normalizeText(event)}|${inicio}`
  const template: ParleyLeg = {
    id: `manual-${normalizeText(`${input.sport}-${event}-${inicio}`).replace(/[^a-z0-9]+/g, '-')}`,
    sport: input.sport,
    competition: 'Partido manual',
    event,
    market: 'Gana',
    line: 'ML',
    selection: home,
    odds: 0,
    investigacion: null,
    inicio,
    consenso: null,
    esDatoReal: false,
    fuenteDato: 'Cuota manual',
    cuotaManual: true,
  }
  return { key, sport: input.sport, event, home, away, template }
}
