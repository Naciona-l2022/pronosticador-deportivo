import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Market, Parley, ParleyLeg, Sport, SportFilter } from '../types'
import { formatCurrency, formatOdds, formatSignedCurrency } from '../utils/format'
import { prioritySortKey } from '../utils/competitionPriority'
import { RISK_FIT_SUFFIX, RISK_META, SPORTS_META, SPORT_ORDER, SUPPORTED_MARKETS, riskFitNote } from '../utils/parley'
import { parseEvent } from '../utils/matches'
import { FreeMarketPanel } from './FreeMarketPanel'
import { useAgendaMatches } from '../hooks/useAgendaMatches'
import { agendaWindowSelections } from '../utils/agendaLegs'
import { assignRiskLevel, calculateParley, calculatePayout } from '../utils/parleyCalculator'
import { SOUTH_AMERICA_ODDS_KEYS } from '../services/matchCenterService'
import { upcomingWindowSelections, type WindowSelection } from '../utils/selectionWindow'
import { addDays, bogotaDateKey, formatLocalTime, formatRelativeKickoff } from '../utils/week'
import { RiskBadge } from './RiskBadge'
import { LegCrest } from './TeamCrest'
import { MatchDetail } from './MatchDetail'
import { refFromLeg, type MatchRef } from '../services/matchDetailService'
import { MatchPickBar, MatchPickToggle } from './MatchPickBar'
import { matchKeyOf } from '../utils/autoParley'
import { MARKET_LABELS } from '../utils/parley'
import { useMatchResearch, type MatchResearchEntry } from '../hooks/useMatchResearch'
import { researchPick, scoredOptionsFor, tightReasonFor, type ScoredLeg } from '../utils/autoParley'
import { TIGHT_REASON_TEXT, legResearchFor, type MatchResearch } from '../utils/matchResearch'
import { agendaMarketExtras, type MarketWindowSelection } from '../utils/marketExtras'
import { cachedResearch } from '../services/researchService'
import { AGENDA_ESTIMATED_ODDS } from '../utils/agendaLegs'
import { normalizeText } from '../utils/format'
import { ResearchLine } from './ResearchSummary'
import type { LegResearch } from '../types'
import {
  ChartIcon,
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
  SparklesIcon,
  SportIcon,
  XIcon,
} from './icons'

interface ParleyBuilderProps {
  stake: number
  selections: ParleyLeg[]
  /** Deporte activo en los filtros: limita las selecciones disponibles. */
  sport: SportFilter
  onAdd: (parley: Parley) => void
  /** Pedido externo (lista de partidos) para agregar o quitar una selección. */
  ticketRequest?: BuilderTicketRequest | null
  /** Informa las selecciones que hay en el ticket. */
  onTicketChange?: (legs: TicketLegRef[]) => void
  /** "Armar parley con selección": partidos marcados (claves de matchKeyOf). */
  pickedKeys?: ReadonlySet<string>
  pickedCount?: number
  pickedHidden?: number
  buildingPicked?: boolean
  onTogglePick?: (match: MatchRef) => void
  onClearPicks?: () => void
  onBuildPicked?: () => void
}

export interface TicketLegRef {
  id: string
  sport: Sport
}

export interface BuilderTicketRequest {
  selection: ParleyLeg
  /**
   * 'replace' vacía el ticket y deja solo esta selección (cambio de deporte).
   * 'load' reemplaza el ticket por `legs` (propuesta del modo respaldo).
   */
  action: 'add' | 'remove' | 'replace' | 'load'
  /** Patas a cargar con 'load'. */
  legs?: ParleyLeg[]
  /** Con 'load': mercados alternativos de cada pata (por id de la pata). */
  alternatives?: Record<string, ParleyLeg[]>
  /** Con 'load': aviso a mostrar sobre el ticket armado. */
  message?: string
  /** Cambia en cada pedido para poder repetir la misma acción. */
  nonce: number
}

interface BuilderLeg extends Omit<ParleyLeg, 'odds'> {
  /** Borrador de texto para permitir editar la cuota sin saltos. */
  oddsInput: string
}

/** Cuota escrita válida (mayor que 1). Las patas manuales empiezan vacías. */
function isValidOddsInput(input: string): boolean {
  const value = Number.parseFloat(input.replace(',', '.'))
  return Number.isFinite(value) && value > 1
}

function parseOdds(input: string): number {
  const value = Number.parseFloat(input.replace(',', '.'))
  return Number.isFinite(value) && value > 0 ? Math.max(1.01, value) : 1.01
}

function toBuilderLeg(selection: ParleyLeg): BuilderLeg {
  const { odds, ...rest } = selection
  // Sin cuota conocida no se inventa: el usuario la escribe.
  return { ...rest, oddsInput: odds > 1 ? odds.toFixed(2) : '' }
}

function initialBuilderLegs(available: MarketWindowSelection[]): BuilderLeg[] {
  // Se arranca con dos patas reales de partidos distintos que aún no empiezan.
  // Sin partidos reales en la ventana, el ticket empieza vacío (sin relleno).
  const picked: ParleyLeg[] = []
  for (const { selection, started, extra } of available) {
    if (started || extra || picked.some((leg) => leg.event === selection.event)) continue
    picked.push(selection)
    if (picked.length === 2) break
  }
  return picked.map(toBuilderLeg)
}

/** Ventana de fechas del listado (hora de Colombia). */
type DayWindow = 'ambos' | 'hoy' | 'manana'

const DAY_WINDOW_OPTIONS: { id: DayWindow; label: string }[] = [
  { id: 'ambos', label: 'Hoy y mañana' },
  { id: 'hoy', label: 'Hoy' },
  { id: 'manana', label: 'Mañana' },
]

const DAY_WINDOW_EMPTY: Record<DayWindow, string> = {
  ambos: 'hoy ni mañana',
  hoy: 'hoy',
  manana: 'mañana',
}

function inDayWindow(selection: ParleyLeg, window: DayWindow, now = Date.now()): boolean {
  if (window === 'ambos') return true
  const today = bogotaDateKey(now)
  const day = selection.inicio ? bogotaDateKey(Date.parse(selection.inicio)) : null
  return day === (window === 'hoy' ? today : addDays(today, 1))
}

/** Pata del ticket como ParleyLeg (para la ficha y la investigación). */
function asParleyLeg(leg: BuilderLeg): ParleyLeg {
  const { oddsInput, ...rest } = leg
  return { ...rest, odds: isValidOddsInput(oddsInput) ? parseOdds(oddsInput) : 0 }
}

/** Mismo mercado, línea y selección (ids distintos según el origen). */
function sameOption(a: Pick<ParleyLeg, 'market' | 'line' | 'selection'>, b: Pick<ParleyLeg, 'market' | 'line' | 'selection'>): boolean {
  return a.market === b.market && a.line === b.line && normalizeText(a.selection) === normalizeText(b.selection)
}

/** Cuota genérica de la agenda (2.20 / 3.20…) que el usuario aún no tocó. */
function isAgendaPlaceholder(leg: BuilderLeg): boolean {
  if (!leg.cuotaEstimada || !leg.id.startsWith('centro-')) return false
  const sideKey = leg.id.endsWith('-away') ? 'away' : leg.id.endsWith('-home') ? 'home' : null
  return sideKey !== null && leg.oddsInput === AGENDA_ESTIMATED_ODDS[leg.sport][sideKey].toFixed(2)
}

interface LegResearchView {
  loading: boolean
  /** Terminó sin datos suficientes. */
  empty: boolean
  research: LegResearch | null
  /** Mercados del partido (con la investigación) para el selector. */
  options: ParleyLeg[]
  /** Pick con más respaldo, si es distinto de la pata actual. */
  suggestion: ParleyLeg | null
  /** Por qué el cruce es parejo (la sugerencia evita "Gana ML"), o null. */
  tight: string | null
}

/** Texto corto de una opción de mercado para el selector del ticket. */
function choiceLabel(leg: ParleyLeg): string {
  const odds = leg.odds > 1 ? `${leg.odds.toFixed(2)} ${leg.esDatoReal ? 'real' : 'est.'}` : 'sin cuota'
  const what = (() => {
    switch (leg.market) {
      case 'Gana':
        return `Ganador: ${leg.selection}`
      case 'Gana o Empata':
        return `Doble oportunidad: ${leg.selection} o empate`
      case 'Sin empate':
        return 'Doble oportunidad: 12 (sin empate)'
      case 'Goles':
      case 'Puntos totales':
      case 'Tiros de Esquina':
      case 'Amarillas':
        return `${MARKET_LABELS[leg.market]}: ${leg.line}`
      case 'Tiro al Arco de Jugador':
        return `Tiro al arco: ${leg.selection} · ${leg.line}`
      case 'Atajadas del Arquero':
        return `${leg.selection} · ${leg.line}`
      case 'Ambos Marcan':
        return `Ambos marcan: ${leg.line}`
      case 'Hándicap':
        return `Hándicap: ${leg.selection} ${leg.line}`
      default:
        return `${MARKET_LABELS[leg.market]}: ${leg.selection} ${leg.line}`
    }
  })()
  return `${what} · ${odds}`
}

/** Equipos de un partido "Local vs Visitante". */
function eventTeams(event: string): string[] {
  const sides = parseEvent(event)
  return sides ? [sides.home, sides.away] : []
}

/** Un grupo por deporte visible, aunque esté vacío (para avisarlo). */
function groupSelectionsBySport(available: WindowSelection[], sports: Sport[]) {
  return sports.map((sport) => ({
    sport,
    selections: available.filter(({ selection }) => selection.sport === sport),
  }))
}

export function ParleyBuilder({
  stake,
  selections,
  sport,
  onAdd,
  ticketRequest = null,
  onTicketChange,
  pickedKeys,
  pickedCount = 0,
  pickedHidden = 0,
  buildingPicked = false,
  onTogglePick,
  onClearPicks,
  onBuildPicked,
}: ParleyBuilderProps) {
  // Solo partidos reales de hoy o mañana (hora de Colombia) que no han terminado.
  // Filtro estricto: solo el deporte elegido en la cabecera y la ventana de
  // fechas elegida aquí (hoy y mañana, solo hoy o solo mañana).
  const visibleSports = useMemo<Sport[]>(() => (sport === 'todos' ? SPORT_ORDER : [sport]), [sport])
  const [dayWindow, setDayWindow] = useState<DayWindow>('ambos')
  const [open, setOpen] = useState(false)
  // Agenda real (ESPN / calendario) de hoy y mañana: se carga al abrir el
  // constructor y completa los partidos que no tienen cuota de la API.
  const agenda = useAgendaMatches(visibleSports, open)
  const realWindow = useMemo(() => upcomingWindowSelections(selections), [selections])
  const agendaWindow = useMemo(
    () => agendaWindowSelections(agenda.matches, selections),
    [agenda.matches, selections],
  )
  // Otros mercados de los partidos de agenda (doble oportunidad, ambos marcan,
  // goles, córners, amarillas, jugador, arquero) con cuota estimada editable.
  const agendaExtras = useMemo(
    () => agendaMarketExtras(agendaWindow, (ref) => cachedResearch(ref) ?? null),
    [agendaWindow],
  )
  const visibleSelections = useMemo<MarketWindowSelection[]>(
    () =>
      [...realWindow, ...agendaWindow, ...agendaExtras]
        .filter(
          ({ selection }) =>
            visibleSports.includes(selection.sport) && inDayWindow(selection, dayWindow),
        )
        // Principales primero (cuota real antes que agenda) y luego por hora.
        .sort(
          (a, b) =>
            Number(!a.selection.esDatoReal) - Number(!b.selection.esDatoReal) ||
            prioritySortKey(a.selection) - prioritySortKey(b.selection) ||
            Date.parse(a.selection.inicio as string) - Date.parse(b.selection.inicio as string) ||
            a.selection.event.localeCompare(b.selection.event),
        ),
    [realWindow, agendaWindow, agendaExtras, visibleSports, dayWindow],
  )
  const realCount = visibleSelections.filter(({ selection }) => selection.esDatoReal).length
  const agendaCount = visibleSelections.filter(({ selection, extra }) => !extra && !selection.esDatoReal).length
  // Filtros libres del listado: un mercado concreto y/o un equipo.
  const [marketFilter, setMarketFilter] = useState<Market | 'todos'>('todos')
  const [teamFilter, setTeamFilter] = useState('')
  // null = automático: abierto si no hay ningún partido que listar (sin
  // esperar a la agenda, que puede tardar o fallar sin conexión).
  const [freeOpenChoice, setFreeOpen] = useState<boolean | null>(null)
  const freeOpen = freeOpenChoice ?? visibleSelections.length === 0
  // Equipos de las ligas prioritarias primero; luego por nombre.
  const teams = useMemo(() => {
    const rank = new Map<string, number>()
    for (const { selection } of visibleSelections) {
      const key = prioritySortKey(selection)
      for (const team of eventTeams(selection.event)) rank.set(team, Math.min(rank.get(team) ?? key, key))
    }
    return [...rank.keys()].sort(
      (a, b) => (rank.get(a) ?? 99) - (rank.get(b) ?? 99) || a.localeCompare(b, 'es'),
    )
  }, [visibleSelections])
  const activeTeam = teams.includes(teamFilter) ? teamFilter : ''
  const teamSelections = useMemo(
    () =>
      activeTeam
        ? visibleSelections.filter(({ selection }) => eventTeams(selection.event).includes(activeTeam))
        : visibleSelections,
    [visibleSelections, activeTeam],
  )
  const marketCounts = useMemo(() => {
    const counts = new Map<Market, number>()
    for (const { selection } of teamSelections) counts.set(selection.market, (counts.get(selection.market) ?? 0) + 1)
    return counts
  }, [teamSelections])
  const extraCount = useMemo(() => teamSelections.filter(({ extra }) => extra).length, [teamSelections])
  const listedSelections = useMemo(
    () =>
      marketFilter === 'todos'
        ? teamSelections.filter(({ extra }) => !extra)
        : teamSelections.filter(({ selection }) => selection.market === marketFilter),
    [teamSelections, marketFilter],
  )
  const [legs, setLegs] = useState<BuilderLeg[]>(() =>
    initialBuilderLegs(visibleSelections),
  )
  const [title, setTitle] = useState('')
  // Mercados alternativos de las patas armadas con "Armar parley con selección".
  const [alternatives, setAlternatives] = useState<Record<string, ParleyLeg[]>>({})
  const [autoNotice, setAutoNotice] = useState<string | null>(null)
  const [lastAdded, setLastAdded] = useState<string | null>(null)
  const [previousSport, setPreviousSport] = useState(sport)
  const [handledNonce, setHandledNonce] = useState(ticketRequest?.nonce ?? 0)
  // Pata sin cuota recién agregada: su casilla de cuota recibe el foco.
  const [focusRequest, setFocusRequest] = useState<{ id: string; n: number } | null>(null)
  const setFocusLegId = (id: string) => setFocusRequest((current) => ({ id, n: (current?.n ?? 0) + 1 }))
  // Ficha del partido (resumen, predicciones, cuotas y alineaciones).
  const [detailLeg, setDetailLeg] = useState<ParleyLeg | null>(null)
  const detailRef = useMemo(() => (detailLeg ? refFromLeg(detailLeg) : null), [detailLeg])
  const closeDetail = useCallback(() => setDetailLeg(null), [])

  useEffect(() => {
    if (!focusRequest) return
    document
      .querySelector<HTMLInputElement>(`[data-odds-for="${CSS.escape(focusRequest.id)}"]`)
      ?.focus({ preventScroll: true })
  }, [focusRequest])

  // Pedidos desde "Partidos del día": se aplican una sola vez por nonce.
  if (ticketRequest && ticketRequest.nonce !== handledNonce) {
    setHandledNonce(ticketRequest.nonce)
    const { selection, action } = ticketRequest
    if (action === 'load') {
      const loaded = (ticketRequest.legs ?? [selection]).filter((leg) => sport === 'todos' || leg.sport === sport)
      setLegs(loaded.map(toBuilderLeg))
      setAlternatives(ticketRequest.alternatives ?? {})
      setAutoNotice(ticketRequest.message ?? null)
      setOpen(true)
      setLastAdded(null)
    } else if (action !== 'remove' && sport !== 'todos' && selection.sport !== sport) {
      // Con un deporte elegido, el ticket no mezcla otros deportes.
    } else if (action === 'replace') {
      setLegs([toBuilderLeg(selection)])
      setOpen(true)
      setLastAdded(null)
    } else if (action === 'add') {
      setLegs((current) =>
        current.some((leg) => leg.id === selection.id)
          ? current
          : [...current, toBuilderLeg(selection)],
      )
      if (!(selection.odds > 1)) setFocusLegId(selection.id)
      setOpen(true)
      setLastAdded(null)
    } else {
      setLegs((current) => current.filter((leg) => leg.id !== selection.id))
    }
  }

  useEffect(() => {
    onTicketChange?.(legs.map((leg) => ({ id: leg.id, sport: leg.sport })))
  }, [legs, onTicketChange])

  // Al cambiar el filtro de deporte se quitan del ticket las patas de otros deportes.
  if (previousSport !== sport) {
    setPreviousSport(sport)
    if (sport !== 'todos') {
      setLegs((current) => current.filter((leg) => leg.sport === sport))
    }
  }

  const groups = useMemo(
    () => groupSelectionsBySport(listedSelections, visibleSports),
    [listedSelections, visibleSports],
  )
  const selectedIds = useMemo(() => new Set(legs.map((leg) => leg.id)), [legs])

  // Investigación previa de cada partido del ticket (ESPN / API-Sports, con caché).
  const ticketRefs = useMemo(
    () =>
      legs
        .map((leg) => refFromLeg(asParleyLeg(leg)))
        .filter((ref): ref is MatchRef => ref !== null && ref.sport !== 'tenis'),
    [legs],
  )
  const applyResearch = useCallback(
    (key: string, entry: MatchResearchEntry) => {
      if (!entry.research && !entry.detail?.odds) return
      // La cuota genérica de la agenda (2.20 / 3.20…) pasa a la real de
      // DraftKings (ESPN) si existe para esa selección o, si no, a la estimada
      // con la investigación ("Cuota estimada · editable"). La que escribió el
      // usuario no se toca.
      setLegs((current) =>
        current.map((leg) => {
          if (!isAgendaPlaceholder(leg)) return leg
          const ref = refFromLeg(asParleyLeg(leg))
          if (!ref || matchKeyOf(ref) !== key) return leg
          const own = scoredOptionsFor(ref, selections, entry.detail, entry.research).find((item) => sameOption(item.leg, leg))
          if (!own || !(own.leg.odds > 1)) return leg
          // Misma id: su tarjeta sigue marcada como agregada (no se duplica).
          if (own.leg.esDatoReal) return { ...toBuilderLeg(own.leg), id: leg.id }
          return { ...leg, oddsInput: own.leg.odds.toFixed(2), investigacion: own.leg.investigacion ?? leg.investigacion, note: own.leg.note }
        }),
      )
    },
    [selections],
  )
  const researchResults = useMatchResearch(ticketRefs, selections, applyResearch)
  const scoredByMatch = useMemo(() => {
    const map = new Map<string, { research: MatchResearch | null; scored: ScoredLeg[] }>()
    for (const ref of ticketRefs) {
      const key = matchKeyOf(ref)
      const entry = researchResults[key]
      // Siempre que el partido ya se consultó: con investigación, con cuotas
      // de ESPN o con el modelo base, así cada pata tiene su selector.
      if (!entry || map.has(key)) continue
      map.set(key, { research: entry.research, scored: scoredOptionsFor(ref, selections, entry.detail, entry.research) })
    }
    return map
  }, [ticketRefs, researchResults, selections])
  const researchView = useMemo(() => {
    const view: Record<string, LegResearchView> = {}
    for (const leg of legs) {
      if (leg.sport === 'tenis') continue
      const ref = refFromLeg(asParleyLeg(leg))
      if (!ref) continue
      const key = matchKeyOf(ref)
      const own = leg.investigacion?.real ? leg.investigacion : null
      if (!(key in researchResults)) {
        view[leg.id] = { loading: !own, empty: false, research: own, options: [], suggestion: null, tight: null }
        continue
      }
      const entry = scoredByMatch.get(key)
      if (!entry) {
        view[leg.id] = { loading: false, empty: !own, research: own, options: [], suggestion: null, tight: null }
        continue
      }
      const research = entry.research
      const reason = leg.sport === 'futbol' ? tightReasonFor(entry.scored, ref, research) : null
      const isWinner = leg.market === 'Gana'
      // En cruce parejo, si la pata es "Gana ML" se sugiere doble oportunidad,
      // ambos marcan o goles (primero con cuota real). Sin cruce parejo, solo
      // se sugiere el pick con más respaldo para patas sin cuota real.
      let pick: ParleyLeg | null = null
      if (reason && isWinner) {
        const real = researchPick(entry.scored, research, { tight: true, onlyReal: true })
        const estimated = researchPick(entry.scored, research, { tight: true })
        pick = real && real.market !== 'Gana' ? real : estimated && estimated.market !== 'Gana' ? estimated : null
      } else if (!leg.esDatoReal && research) {
        pick = researchPick(entry.scored, research, { tight: reason !== null })
      }
      const match = entry.scored.find((item) => sameOption(item.leg, leg))
      view[leg.id] = {
        loading: false,
        empty: !own && !research,
        research: own ?? (research ? legResearchFor(leg, match?.probability ?? null, research) : null),
        options: entry.scored.map((item) => item.leg),
        suggestion: pick && !sameOption(pick, leg) && !selectedIds.has(pick.id) ? pick : null,
        tight: reason && isWinner ? TIGHT_REASON_TEXT[reason] : null,
      }
    }
    return view
  }, [legs, researchResults, scoredByMatch, selectedIds])

  const calculation = useMemo(
    () => calculateParley(legs.map((leg) => ({ odds: parseOdds(leg.oddsInput) }))),
    [legs],
  )
  const payout = useMemo(
    () => calculatePayout(stake, calculation.totalOdds),
    [stake, calculation.totalOdds],
  )

  // Patas manuales sin cuota escrita: no se calcula nada con valores inventados.
  const missingOdds = legs.filter((leg) => !isValidOddsInput(leg.oddsInput)).length
  // Nivel automático según la cuota total actual: se actualiza al agregar o
  // quitar selecciones y nunca bloquea el guardado (entre tramos, el más cercano).
  const assignment = missingOdds > 0 || legs.length === 0 ? null : assignRiskLevel(calculation.totalOdds)
  const risk = assignment?.level ?? null
  const fitNote = assignment ? riskFitNote(calculation.totalOdds, assignment) : null
  const canAdd = legs.length >= 1 && missingOdds === 0 && calculation.totalOdds >= 1.01

  function toggleOpen() {
    setOpen((current) => {
      if (!current) setLastAdded(null)
      return !current
    })
  }

  function addSelection(selection: ParleyLeg) {
    setLegs((current) => {
      if (current.some((leg) => leg.id === selection.id)) return current
      return [...current, toBuilderLeg(selection)]
    })
    // Sin cuota de la API: el cursor va directo a su casilla de cuota.
    if (!(selection.odds > 1)) setFocusLegId(selection.id)
  }

  /** Desde la ficha: agrega la selección o la quita si ya está en el ticket. */
  function toggleSelection(selection: ParleyLeg) {
    if (selectedIds.has(selection.id)) removeLeg(selection.id)
    else {
      if (sport !== 'todos' && selection.sport !== sport) return
      addSelection(selection)
    }
  }

  function removeLeg(id: string) {
    setLegs((current) => current.filter((leg) => leg.id !== id))
  }

  /** Cambia el mercado de una pata armada automáticamente (misma posición). */
  function swapLeg(oldId: string, next: ParleyLeg) {
    if (oldId === next.id || legs.some((leg) => leg.id === next.id)) return
    setLegs((current) => current.map((leg) => (leg.id === oldId ? toBuilderLeg(next) : leg)))
    setAlternatives((current) => {
      const list = current[oldId]
      if (!list) return current
      const rest = Object.fromEntries(Object.entries(current).filter(([key]) => key !== oldId))
      return { ...rest, [next.id]: list }
    })
  }

  function updateOdds(id: string, value: string) {
    setLegs((current) =>
      current.map((leg) => (leg.id === id ? { ...leg, oddsInput: value } : leg)),
    )
  }

  function normalizeOdds(id: string) {
    setLegs((current) =>
      current.map((leg) =>
        leg.id === id && leg.oddsInput.trim() !== ''
          ? { ...leg, oddsInput: parseOdds(leg.oddsInput).toFixed(2) }
          : leg,
      ),
    )
  }

  function resetBuilder() {
    setLegs([])
    setTitle('')
    setAlternatives({})
    setAutoNotice(null)
  }

  function handleAdd() {
    if (!canAdd) return
    const level = assignRiskLevel(calculation.totalOdds)?.level ?? 'moderada'

    const stamp = Date.now()
    const resolvedLegs = legs.map(({ oddsInput, ...leg }, index): ParleyLeg => ({
      ...leg,
      id: `${leg.id}-${stamp}-${index}`,
      odds: parseOdds(oddsInput),
      // La ficha de investigación viaja con el parley (Firestore).
      investigacion: researchView[leg.id]?.research ?? leg.investigacion,
    }))

    const sports = SPORT_ORDER.filter((sport) =>
      resolvedLegs.some((leg) => leg.sport === sport),
    )

    const newParley: Parley = {
      id: `custom-${stamp}`,
      title:
        title.trim() ||
        `Parley personalizado · ${resolvedLegs.length} ${
          resolvedLegs.length === 1 ? 'pata' : 'patas'
        }`,
      sports,
      legs: resolvedLegs,
      nivel: level,
      confidence: level === 'moderada' ? 78 : level === 'riesgo' ? 64 : 48,
      analysis: `Ticket armado con ${resolvedLegs.length} ${
        resolvedLegs.length === 1 ? 'selección' : 'selecciones'
      } y una cuota total de ${formatOdds(calculation.totalOdds)}: nivel ${
        RISK_META[level].shortLabel
      }${fitNote ? ' (tramo más cercano)' : ''}. ${
        resolvedLegs.every((leg) => leg.esDatoReal && !leg.cuotaEnCache)
          ? 'Cuotas reales de la API al momento de armarlo: pueden cambiar en la casa de apuestas.'
          : resolvedLegs.every((leg) => leg.esDatoReal)
            ? 'Cuotas reales de la API guardadas en caché (sin créditos en ese momento): confírmalas en tu casa de apuestas.'
          : resolvedLegs.some((leg) => leg.cuotaEstimada)
            ? 'Incluye cuotas estimadas de referencia o escritas a mano, no de la API: revisa cada pata antes de asumir el riesgo.'
            : 'Incluye cuotas escritas a mano: revisa cada pata antes de asumir el riesgo.'
      }`,
      research: resolvedLegs
        .map((leg) => leg.note)
        .filter((note): note is string => Boolean(note)),
      custom: true,
    }

    onAdd(newParley)
    setLastAdded(newParley.title)
    setLegs([])
    setTitle('')
    setAlternatives({})
    setAutoNotice(null)
    setOpen(false)
  }

  const addLabel =
    legs.length === 0
      ? 'Elige al menos 1 selección'
      : missingOdds > 0
        ? `Escribe la cuota de ${missingOdds} ${missingOdds === 1 ? 'pata' : 'patas'}`
        : assignment
          ? `Guardar como ${RISK_META[assignment.level].shortLabel}${RISK_FIT_SUFFIX[assignment.fit]} · ${formatCurrency(payout.payout)}`
          : `Agregar a la lista · ${formatCurrency(payout.payout)}`

  return (
    <div
      id="armar-parley"
      className="mt-6 scroll-mt-4 min-w-0 overflow-hidden rounded-2xl border card-premium"
    >
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls="parley-builder-panel"
        className="flex w-full items-center gap-3 p-3.5 text-left transition hover:bg-white/[0.03] focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none sm:p-4"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-white/[0.03] text-slate-300">
          <PlusIcon className="h-4.5 w-4.5" />
        </span>
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold text-white">
            Armar parley
          </span>
          <span className="mt-0.5 block truncate text-[11px] text-slate-400">
            Elige selecciones, ajusta cuotas y mira el riesgo en vivo
          </span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2.5">
          <span className="hidden font-mono text-[11px] text-slate-300 sm:inline">
            {legs.length === 0 ? 'Nuevo' : missingOdds > 0 ? 'Falta cuota' : formatOdds(calculation.totalOdds)}
          </span>
          <ChevronDownIcon
            className={`h-4 w-4 text-slate-400 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {lastAdded ? (
        <p
          className="flex items-center gap-1.5 border-t border-acid/15 px-4 py-2.5 text-[11.5px] text-acid"
          aria-live="polite"
        >
          <CheckIcon className="h-3.5 w-3.5 shrink-0" />
          Agregado a la lista: <span className="font-semibold">{lastAdded}</span>
        </p>
      ) : null}

      {open ? (
        <div id="parley-builder-panel" className="border-t border-line/70 p-3.5 sm:p-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            {/* Selector de selecciones */}
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
                  Selecciones disponibles
                </p>
                <p className="text-[11.5px] text-slate-400">
                  {selectedIds.size} en el ticket
                </p>
              </div>
              <p className="mt-0.5 text-[10.5px] text-slate-500">
                Partidos reales · hora de Colombia · {realCount} con cuota de la API
                {agendaCount > 0 ? ` · ${agendaCount} de la agenda con cuota estimada · editable` : ''}
                {agenda.loading ? ' · cargando agenda…' : ''}
              </p>
              {realCount === 0 && agendaCount === 0 ? (
                <p className="mt-1.5 rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-100/90">
                  {agenda.loading
                    ? 'Sin cuotas de la API por ahora; buscando partidos en la agenda. Mientras tanto, usa'
                    : 'Sin cuotas de la API ni partidos de la agenda ahora. Usa'}{' '}
                  «Mercado libre» para escribir el partido y la cuota de tu casa en cualquier
                  mercado: la cuota total, el retorno y el nivel se calculan al instante.
                </p>
              ) : null}
              {realCount === 0 && agendaCount > 0 ? (
                <p className="mt-1.5 rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-100/90">
                  La API de cuotas no está entregando cuotas ahora (sin créditos, sin mercados o
                  límite de peticiones 429). Se muestran los partidos reales de la agenda con cuota
                  estimada · editable: ajústala con la de tu casa en el ticket, o usa «Mercado libre»
                  para otros mercados.
                </p>
              ) : null}
              {onTogglePick && onClearPicks && onBuildPicked ? (
                <MatchPickBar
                  className="mt-2"
                  count={pickedCount}
                  hiddenByFilter={pickedHidden}
                  building={buildingPicked}
                  onClear={onClearPicks}
                  onBuild={onBuildPicked}
                />
              ) : null}
              <div
                role="group"
                aria-label="Fecha de los partidos"
                className="mt-2 flex max-w-full min-w-0 flex-wrap items-center gap-1"
              >
                {DAY_WINDOW_OPTIONS.map((option) => {
                  const active = dayWindow === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDayWindow(option.id)}
                      className={`h-7 shrink-0 rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
                        active
                          ? 'border-white/15 bg-white/[0.08] text-white'
                          : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                      }`}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>

              <div
                role="group"
                aria-label="Filtrar por mercado"
                className="mt-2 flex max-w-full min-w-0 flex-wrap items-center gap-1"
              >
                <span className="mr-0.5 text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">Mercado</span>
                {(['todos', ...SUPPORTED_MARKETS] as const).map((item) => {
                  const active = marketFilter === item
                  const count = item === 'todos' ? teamSelections.length - extraCount : (marketCounts.get(item) ?? 0)
                  return (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMarketFilter(item)}
                      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium whitespace-nowrap transition-all focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
                        active
                          ? 'border-acid/45 bg-acid/[0.12] text-white pill-glow'
                          : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/15 hover:text-slate-200'
                      }`}
                    >
                      {item === 'todos' ? 'Todos' : item}
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">{count}</span>
                    </button>
                  )
                })}
              </div>
              {marketFilter === 'todos' && extraCount > 0 ? (
                <p className="mt-1 text-[10.5px] leading-snug text-slate-500">
                  Elige un mercado para ver doble oportunidad, ambos marcan, goles, córners, amarillas, jugador y arquero
                  ({extraCount} opciones con cuota estimada · editable).
                </p>
              ) : null}

              <label className="mt-2 flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">Equipo</span>
                <select
                  value={activeTeam}
                  onChange={(event) => setTeamFilter(event.target.value)}
                  className="h-8 w-full min-w-0 rounded-lg border border-white/10 bg-black/40 px-2 text-[11.5px] text-slate-100 outline-none focus:border-acid/50 focus:ring-2 focus:ring-acid/20"
                >
                  <option value="">Todos los equipos</option>
                  {teams.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>

              <div className="mt-2 rounded-xl border border-white/[0.08] bg-white/[0.02]">
                <button
                  type="button"
                  onClick={() => setFreeOpen(!freeOpen)}
                  aria-expanded={freeOpen}
                  className="flex w-full items-center gap-2 px-2.5 py-2 text-left focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
                >
                  <PlusIcon className="h-3.5 w-3.5 shrink-0 text-acid" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-semibold text-white">Mercado libre</span>
                    <span className="block truncate text-[10.5px] text-slate-400">
                      Cualquier mercado y equipo · o escribe el partido y su cuota
                    </span>
                  </span>
                  <ChevronDownIcon className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${freeOpen ? 'rotate-180' : ''}`} />
                </button>
                {freeOpen ? (
                  <div className="border-t border-white/[0.06] p-2.5">
                    <FreeMarketPanel
                      selections={visibleSelections.filter(({ extra }) => !extra).map(({ selection }) => selection)}
                      sports={visibleSports}
                      team={activeTeam}
                      selectedIds={selectedIds}
                      onAdd={addSelection}
                    />
                  </div>
                ) : null}
              </div>

              <div className="no-scrollbar mt-2 max-h-[430px] space-y-3 overflow-y-auto pr-0.5">
                {groups.map(({ sport, selections }) => (
                  <div key={sport}>
                    <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-300">
                      <SportIcon
                        sport={sport}
                        className="h-4 w-4"
                      />
                      {SPORTS_META[sport].label}
                    </p>
                    {selections.length === 0 ? (
                      <p className="mt-1.5 rounded-lg border border-dashed border-line/80 bg-base/30 px-2.5 py-2 text-[11px] leading-snug text-slate-400">
                        {marketFilter !== 'todos' || activeTeam
                          ? `Sin cuotas reales de la API para ${marketFilter === 'todos' ? 'ese filtro' : marketFilter}${
                              activeTeam ? ` de ${activeTeam}` : ''
                            } en esta fecha. Ármalo en «Mercado libre» (cuota estimada o escrita por ti).`
                          : `No hay encuentros de ${SPORTS_META[sport].label} programados ${DAY_WINDOW_EMPTY[dayWindow]} con cuotas reales disponibles. No se muestran partidos de ejemplo.`}
                      </p>
                    ) : null}
                    {sport === 'futbol' &&
                    !selections.some(({ selection }) =>
                      SOUTH_AMERICA_ODDS_KEYS.has(selection.ligaKey ?? ''),
                    ) ? (
                      <p className="mt-1 text-[10.5px] leading-snug text-slate-500">
                        Sudamérica: sin cuotas reales para hoy o mañana. The Odds API no cubre
                        Colombia y Argentina, Brasil o la CONMEBOL pueden estar en receso: mira
                        «Sudamérica · hoy y mañana» en el Centro de partidos.
                      </p>
                    ) : null}
                    <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                      {selections.map(({ selection, started }) => {
                        const selected = selectedIds.has(selection.id)
                        // Hora local de Colombia (COT, UTC−5), nunca la del servidor.
                        const kickoff = started
                          ? `En juego · desde ${formatLocalTime(selection.inicio as string)} COT`
                          : `${formatRelativeKickoff(selection.inicio)} COT`

                        return (
                          <div
                            key={selection.id}
                            className={`flex min-w-0 overflow-hidden rounded-lg border transition ${
                              selected
                                ? 'border-acid/25 bg-acid/[0.06]'
                                : 'border-line/80 bg-base/40 hover:border-white/20 hover:bg-white/[0.04]'
                            }`}
                          >
                          <button
                            type="button"
                            onClick={() => addSelection(selection)}
                            disabled={selected}
                            aria-label={`Agregar ${selection.selection}, ${selection.market} ${selection.line}, ${selection.odds > 1 ? `cuota ${formatOdds(selection.odds)}` : 'cuota por escribir'}, ${kickoff ?? ''}`}
                            className={`group flex min-w-0 flex-1 items-start gap-2 p-2 text-left focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
                              selected ? 'cursor-default' : ''
                            }`}
                          >
                            <span className="mt-0.5 shrink-0">
                              <LegCrest leg={selection} size="sm" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[11.5px] font-semibold text-slate-100">
                                {selection.selection}
                              </span>
                              <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                                {selection.event}
                              </span>
                              <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[10.5px]">
                                <span
                                  className={`shrink-0 font-semibold whitespace-nowrap ${
                                    started ? 'text-rose-300' : 'text-slate-200'
                                  }`}
                                >
                                  {kickoff}
                                </span>
                                <span className="truncate text-slate-500" title={selection.competition}>
                                  · {selection.competition}
                                </span>
                              </span>
                              <span className="mt-1 flex items-center gap-1 text-[10.5px] text-slate-400">
                                <span className="truncate">
                                  {selection.market} · {selection.line}
                                </span>
                                {selection.esDatoReal && selection.cuotaEnCache ? (
                                  <span
                                    className="ml-auto shrink-0 rounded border border-sky-400/25 bg-sky-400/10 px-1 py-px text-[10px] font-semibold whitespace-nowrap text-sky-300"
                                    title="Cuota real de la API guardada en caché (sin créditos): puede haber cambiado, edítala en el ticket"
                                  >
                                    Caché · editable
                                  </span>
                                ) : selection.esDatoReal ? (
                                  <span
                                    className="ml-auto shrink-0 rounded border border-emerald-400/25 bg-emerald-400/10 px-1 py-px text-[10px] font-semibold whitespace-nowrap text-emerald-300"
                                    title={`Cuota real de ${selection.proveedor ?? 'The Odds API'} (mediana entre casas)`}
                                  >
                                    Cuota real · API
                                  </span>
                                ) : (
                                  <span
                                    className="ml-auto shrink-0 rounded border border-amber-400/25 bg-amber-400/10 px-1 py-px text-[10px] font-semibold whitespace-nowrap text-amber-200"
                                    title={`${selection.note ?? 'Partido real de la agenda sin cuota de la API'}: ajústala en el ticket`}
                                  >
                                    {selection.origenAgenda ? `Agenda ${selection.origenAgenda.replace(/ \(.*\)$/, '')}` : 'Agenda'} · {selection.cuotaEstimada ? 'cuota estimada · editable' : 'cuota editable'}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="block font-mono text-[11.5px] font-semibold text-slate-200">
                                {selection.odds > 1 ? formatOdds(selection.odds) : '—'}
                              </span>
                              <span
                                className={`mt-1 grid h-5 w-5 place-items-center rounded-full border ${
                                  selected
                                    ? 'border-acid/30 bg-acid/15 text-acid'
                                    : 'border-line text-slate-400 group-hover:border-acid/40 group-hover:text-acid'
                                }`}
                                aria-hidden="true"
                              >
                                {selected ? (
                                  <CheckIcon className="h-3 w-3" />
                                ) : (
                                  <PlusIcon className="h-3 w-3" />
                                )}
                              </span>
                            </span>
                          </button>
                          {(() => {
                            const ref = refFromLeg(selection)
                            return ref && onTogglePick && !started ? (
                              <span className="flex shrink-0 items-start border-l border-white/[0.06] px-1.5 pt-2">
                                <MatchPickToggle
                                  compact
                                  picked={pickedKeys?.has(matchKeyOf(ref)) ?? false}
                                  onToggle={() => onTogglePick(ref)}
                                  label={selection.event}
                                />
                              </span>
                            ) : null
                          })()}
                          {refFromLeg(selection) ? (
                            <button
                              type="button"
                              onClick={() => setDetailLeg(selection)}
                              aria-label={`Ver ficha de ${selection.event}: predicciones, cuotas y alineaciones`}
                              title="Ficha del partido: predicciones, cuotas y alineaciones"
                              className="flex w-11 shrink-0 flex-col items-center justify-center gap-0.5 border-l border-white/[0.06] text-slate-400 transition hover:bg-white/[0.04] hover:text-acid focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
                            >
                              <ChartIcon className="h-3.5 w-3.5" />
                              <span className="text-[9.5px] font-semibold">Ficha</span>
                            </button>
                          ) : null}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Ticket y resumen */}
            <div className="min-w-0 rounded-xl border border-line/80 bg-base/45 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
                  Tu parley
                </p>
                {legs.length > 0 ? (
                  <button
                    type="button"
                    onClick={resetBuilder}
                    className="text-[11.5px] font-medium text-slate-400 transition hover:text-white focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
                  >
                    Limpiar
                  </button>
                ) : null}
              </div>

              <label className="mt-2 block">
                <span className="sr-only">Nombre del parley</span>
                <input
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Nombre del parley (opcional)"
                  maxLength={70}
                  className="h-9 w-full rounded-lg border border-line bg-panel px-2.5 text-[12px] text-white outline-none transition placeholder:text-slate-500 focus:border-acid/50 focus:ring-2 focus:ring-acid/20"
                />
              </label>

              {autoNotice && legs.length > 0 ? (
                <p className="mt-2 rounded-lg border border-acid/20 bg-acid/[0.06] px-2.5 py-1.5 text-[10.5px] leading-snug text-slate-200" aria-live="polite">
                  {autoNotice}
                </p>
              ) : null}
              {legs.length === 0 ? (
                <div className="mt-3 rounded-lg border border-dashed border-line p-5 text-center">
                  <p className="text-[11.5px] text-slate-400">
                    Aún no hay selecciones.
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Toca una opción de la izquierda para empezar.
                  </p>
                </div>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {legs.map((leg, index) => (
                    <li
                      key={leg.id}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-line/70 bg-panel p-2"
                    >
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded border border-line/80 bg-white/[0.04] font-mono text-[10.5px] text-slate-400">
                        {index + 1}
                      </span>
                      <LegCrest leg={leg} size="xs" />
                      <div className="min-w-0 flex-1 basis-[10.5rem]">
                        <p className="text-[11.5px] leading-snug font-semibold break-words text-slate-100">
                          {leg.selection}
                        </p>
                        <p className="text-[10.5px] leading-snug break-words text-slate-400">
                          {leg.event} · {leg.market} {leg.line}
                        </p>
                        {(() => {
                          const list = alternatives[leg.id] ?? researchView[leg.id]?.options ?? []
                          if (list.length < 2) return null
                          // La pata actual siempre aparece (aunque venga de otra fuente).
                          // Si es la misma opción con otra id (agenda → DraftKings), ocupa su lugar sin repetirse.
                          const own = asParleyLeg(leg)
                          const current = list.some((option) => option.id === leg.id)
                            ? list
                            : list.some((option) => sameOption(option, leg))
                              ? list.map((option) => (sameOption(option, leg) ? own : option))
                              : [own, ...list]
                          return (
                            <label className="mt-1 block">
                              <span className="sr-only">Mercado de la pata {index + 1}</span>
                              <select
                                value={leg.id}
                                onChange={(event) => {
                                  const next = current.find((option) => option.id === event.target.value)
                                  if (next) swapLeg(leg.id, next)
                                }}
                                className="h-7 w-full max-w-full rounded-md border border-line bg-base/70 px-1.5 text-[11px] text-slate-100 outline-none focus:border-acid/50 focus:ring-2 focus:ring-acid/20"
                              >
                                {current.map((option) => (
                                  <option key={option.id} value={option.id} disabled={option.id !== leg.id && selectedIds.has(option.id)}>
                                    {choiceLabel(option)}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )
                        })()}
                        <ResearchLine
                          className="mt-1"
                          research={researchView[leg.id]?.research}
                          loading={researchView[leg.id]?.loading}
                          empty={researchView[leg.id]?.empty}
                        />
                        {researchView[leg.id]?.suggestion ? (
                          (() => {
                            const suggestion = researchView[leg.id]?.suggestion as ParleyLeg
                            const tightText = researchView[leg.id]?.tight
                            const probability = suggestion.investigacion?.probabilidad
                            return (
                              <button
                                type="button"
                                onClick={() => swapLeg(leg.id, suggestion)}
                                className="mt-1 inline-flex max-w-full items-start gap-1 rounded-md border border-acid/30 bg-acid/10 px-1.5 py-0.5 text-left text-[10.5px] font-semibold text-acid transition hover:bg-acid/15 focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
                                title={tightText ? `Cruce parejo: ${tightText}` : suggestion.investigacion?.conclusion}
                              >
                                <SparklesIcon className="h-3 w-3 shrink-0" />
                                <span className="min-w-0 break-words">
                                  {tightText ? 'Cruce parejo · alternativa a Gana ML' : 'Pick con más respaldo'}:{' '}
                                  {suggestion.investigacion?.pick ?? choiceLabel(suggestion)}
                                  {typeof probability === 'number' ? ` (${Math.round(probability * 100)}%)` : ''} ·{' '}
                                  {suggestion.odds.toFixed(2)} {suggestion.esDatoReal ? 'real' : 'est.'} · Usar
                                </span>
                              </button>
                            )
                          })()
                        ) : null}
                        {leg.esDatoReal && leg.cuotaEnCache ? (
                          <p className="text-[10px] leading-snug text-sky-300/90" title="Cuota real guardada en caché">
                            Cuota en caché · confírmala con tu casa
                          </p>
                        ) : leg.cuotaEstimada ? (
                          <p className="text-[10px] leading-snug text-sky-300/90" title="Referencia estimada: no viene de la API">
                            Cuota estimada · edítala con la de tu casa
                          </p>
                        ) : leg.cuotaManual ? (
                          <p className="text-[10px] leading-snug text-amber-200/80" title={leg.note}>
                            {leg.id.startsWith('centro-') && leg.note
                              ? `${leg.note} · escribe la cuota de tu casa`
                              : 'Cuota manual · escribe la de tu casa'}
                          </p>
                        ) : null}
                      </div>
                      <div className="ml-auto flex shrink-0 items-center gap-1.5">
                      <label
                        className={`flex shrink-0 items-center gap-1 rounded-md border bg-base/70 px-1.5 py-1 focus-within:border-acid/50 ${
                          isValidOddsInput(leg.oddsInput) ? 'border-line' : 'border-amber-400/50'
                        }`}
                      >
                        <span className="sr-only">
                          Cuota de {leg.selection}
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={leg.oddsInput}
                          onChange={(event) => updateOdds(leg.id, event.target.value)}
                          onBlur={() => normalizeOdds(leg.id)}
                          aria-label={`Cuota de ${leg.selection}`}
                          data-odds-for={leg.id}
                          placeholder="—"
                          aria-invalid={!isValidOddsInput(leg.oddsInput)}
                          className="w-12 bg-transparent text-right font-mono text-[11px] font-semibold text-white outline-none"
                        />
                        <span className="font-mono text-[11px] text-slate-400">x</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => removeLeg(leg.id)}
                        aria-label={`Quitar ${leg.selection}`}
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-slate-400 transition hover:bg-rose-400/10 hover:text-rose-300 focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
                      >
                        <XIcon className="h-3 w-3" />
                      </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-t border-line/70 pt-3">
                <div>
                  <p className="text-[10.5px] font-semibold tracking-[0.06em] text-muted uppercase">
                    Cuota total
                  </p>
                  <p className="mt-0.5 text-[28px] leading-none font-semibold tracking-tight text-white tabular-nums">
                    {missingOdds > 0 ? '—' : calculation.totalOdds.toFixed(2)}
                    <span className="text-acid">x</span>
                  </p>
                </div>
                <div className="justify-self-end text-right">
                  {legs.length === 0 ? (
                    <span className="inline-flex rounded-full border border-line bg-white/[0.03] px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                      Sin selecciones
                    </span>
                  ) : missingOdds > 0 ? (
                    <span className="inline-flex rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300">
                      Falta cuota
                    </span>
                  ) : risk && assignment ? (
                    <RiskBadge level={risk} fit={assignment.fit} />
                  ) : null}
                  <p className="mt-1 text-[11px] text-slate-400">
                    {legs.length} {legs.length === 1 ? 'selección' : 'selecciones'}
                  </p>
                </div>
              </div>

              {fitNote ? (
                <p
                  className="mt-2 rounded-lg border border-line/80 bg-white/[0.03] px-2.5 py-2 text-[11px] leading-snug break-words text-slate-300"
                  role="status"
                >
                  {fitNote} Puedes guardarlo igual.
                </p>
              ) : null}

              <div className="mt-2 grid grid-cols-3 overflow-hidden rounded-lg border border-line/80 bg-panel/50">
                <div className="px-2 py-2">
                  <p className="text-[10px] font-semibold tracking-[0.1em] text-muted uppercase">
                    Inversión
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] font-semibold text-slate-300">
                    {formatCurrency(payout.stake)}
                  </p>
                </div>
                <div className="border-x border-line/70 px-2 py-2">
                  <p className="text-[10px] font-semibold tracking-[0.1em] text-muted uppercase">
                    Retorno
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] font-semibold text-white">
                    {missingOdds > 0 ? '—' : formatCurrency(payout.payout)}
                  </p>
                </div>
                <div className="px-2 py-2">
                  <p className="text-[10px] font-semibold tracking-[0.1em] text-muted uppercase">
                    Ganancia
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] font-bold text-emerald-300 tabular-nums">
                    {missingOdds > 0 ? '—' : formatSignedCurrency(payout.profit)}
                  </p>
                </div>
              </div>
              <p className="mt-1 text-right text-[10.5px] text-slate-400">
                Montos en pesos colombianos (COP)
              </p>

              <button
                type="button"
                onClick={handleAdd}
                disabled={!canAdd}
                className="mt-2.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-acid px-3 text-[12px] font-bold text-black transition hover:bg-[#8cc2ff] focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-slate-500"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                {addLabel}
              </button>
              {legs.length === 0 ? (
                <p className="mt-1.5 text-center text-[10.5px] text-slate-400">
                  Agrega selecciones: el nivel (Moderada, Riesgo alto o Súper riesgo) se
                  asigna solo según la cuota total.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {detailRef ? (
        <MatchDetail
          match={detailRef}
          selections={selections}
          ticketIds={selectedIds}
          onPick={toggleSelection}
          onClose={closeDetail}
          onOpenTicket={closeDetail}
        />
      ) : null}
    </div>
  )
}
