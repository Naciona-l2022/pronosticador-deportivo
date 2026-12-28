import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DailyGenerator } from './components/DailyGenerator'
import { DataSourceNotice } from './components/DataSourceNotice'
import { EmptyState } from './components/EmptyState'
import { Footer } from './components/Footer'
import { Header } from './components/Header'
import { Hero } from './components/Hero'
import { MatchCenter } from './components/MatchCenter'
import {
  ParleyBuilder,
  type BuilderTicketRequest,
  type TicketLegRef,
} from './components/ParleyBuilder'
import { PerformanceBar } from './components/PerformanceBar'
import { RiskSection } from './components/RiskSection'
import {
  fetchLegStates,
  isLegacyRealLeg,
  resolveLegacyLegs,
  type LegMatchState,
} from './services/matchCenterService'
import {
  loadSportsData,
  type SportsDataSnapshot,
} from './services/sportsDataService'
import type {
  LegManualStatus,
  Parley,
  ParleyFilters,
  ParleyLeg,
  ParleyResultRecord,
  ParleyResultStatus,
} from './types'
import { formatCurrency } from './utils/format'
import { countByRisk, filterParleys, groupByRisk, parleyRiskAssignment } from './utils/parley'
import { calculateParleyPayout } from './utils/parleyCalculator'
import { evaluateParley, isSettleableLeg, settledLegs, type FinalScore } from './utils/parleySettlement'
import { RefreshIcon } from './components/icons'
import { useCloudParleys, type CloudSyncState } from './hooks/useCloudParleys'
import {
  ensureParleyDate,
  formatParleyDay,
  formatShortDay,
  NO_DATE_KEY,
  parleyDayKey,
  parleyDayView,
  parleysOfDay,
  stampParleyDate,
  type ParleyDayView,
} from './utils/parleyDay'
import { bogotaDateKey } from './utils/week'
import { loadMatchDetail, type MatchRef } from './services/matchDetailService'
import { loadResearch } from './services/researchService'
import { buildAutoTicket, matchKeyOf } from './utils/autoParley'

const STAKE_STORAGE_KEY = 'pronosticador-pro:stake'
/**
 * Claves heredadas (antes de las cuentas): solo se leen para migrar a la
 * nube la primera vez y luego se borran, para que otra cuenta en este mismo
 * navegador no las herede.
 */
const CUSTOM_PARLEYS_STORAGE_KEY = 'pronosticador-pro:custom-parleys'
const RESULTS_STORAGE_KEY = 'pronosticador-pro:results'

/** Copia local por usuario (respaldo offline de lo que hay en Firestore). */
function userStorageKeys(uid: string | null) {
  return uid
    ? {
        parleys: `pronosticador-pro:u:${uid}:custom-parleys`,
        results: `pronosticador-pro:u:${uid}:results`,
      }
    : { parleys: CUSTOM_PARLEYS_STORAGE_KEY, results: RESULTS_STORAGE_KEY }
}

/** Lee la copia del usuario; si no existe aún, la heredada (para migrarla). */
function readStoredJson(uid: string | null, kind: 'parleys' | 'results'): unknown {
  try {
    const own = window.localStorage.getItem(userStorageKeys(uid)[kind])
    const raw = own ?? window.localStorage.getItem(userStorageKeys(null)[kind])
    return raw ? (JSON.parse(raw) as unknown) : null
  } catch {
    return null
  }
}

function clearLegacyStorage() {
  try {
    window.localStorage.removeItem(CUSTOM_PARLEYS_STORAGE_KEY)
    window.localStorage.removeItem(RESULTS_STORAGE_KEY)
  } catch {
    // Sin acceso a localStorage: no hay nada que limpiar.
  }
}
/**
 * Versión anterior: lista de parleys "bloqueados" (incluía los que solo se
 * pusieron en Pendiente). Ya no se usa: el bloqueo es un cierre manual vigente.
 */
const LEGACY_MANUAL_RESULTS_STORAGE_KEY = 'pronosticador-pro:results-manual'
/**
 * Cada cuánto se vuelven a buscar resultados finalizados. ESPN es gratis; The
 * Odds API solo se usa en ligas sin ESPN y con caché de 20 min.
 */
const SETTLEMENT_INTERVAL_MS = 2 * 60 * 1000
/** Con alguna pata en juego, su estado se refresca cada 30 s (ESPN, gratis). */
const LIVE_LEGS_POLL_MS = 30 * 1000

const timeFormatter = new Intl.DateTimeFormat('es-CO', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
})
const DEFAULT_STAKE = '20000'
const DEFAULT_FILTERS: ParleyFilters = { sport: 'todos', risk: 'todos', query: '' }

const syncTime = new Intl.DateTimeFormat('es-CO', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
})

/**
 * Línea discreta bajo "Rendimiento registrado". Sin errores técnicos: si la
 * nube no responde, los parleys siguen guardados en el dispositivo y se
 * sincronizan solos al volver la conexión.
 */
function CloudSyncNote({ state }: { state: CloudSyncState }) {
  if (state.kind === 'off') return null
  const text =
    state.kind === 'synced'
      ? `Guardado en tu cuenta · ${syncTime.format(state.at)} · igual en celular y PC`
      : state.kind === 'pending'
        ? 'Guardado en este dispositivo · se sincroniza con tu cuenta automáticamente'
        : 'Cargando tus parleys…'
  return (
    <p role="status" aria-live="polite" className="mt-1.5 px-1 text-[11px] leading-snug break-words text-slate-500">
      {text}
    </p>
  )
}

/** Pata de ejemplo/respaldo: sin cuota real ni cuota escrita por el usuario. */
function isFallbackLeg(leg: Parley['legs'][number]): boolean {
  return !leg.esDatoReal && !leg.cuotaManual
}

function readStoredStake(): string {
  try {
    const stored = window.localStorage.getItem(STAKE_STORAGE_KEY)
    // Los valores bajos corresponden a la versión anterior en USD.
    if (stored && Number.parseFloat(stored) >= 1000) return stored
  } catch {
    // localStorage puede no estar disponible en modo privado.
  }
  return DEFAULT_STAKE
}

function isStoredParley(value: unknown): value is Parley {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<Parley>
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.title === 'string' &&
    Array.isArray(candidate.sports) &&
    Array.isArray(candidate.legs) &&
    candidate.legs.every(
      (leg) =>
        Boolean(leg) &&
        typeof leg.id === 'string' &&
        Number.isFinite(leg.odds) &&
        leg.odds > 0,
    )
  )
}

function readStoredCustomParleys(uid: string | null): Parley[] {
  const parsed = readStoredJson(uid, 'parleys')
  // Fecha propia de cada parley: la guardada o, si falta, la de sus datos.
  return Array.isArray(parsed) ? parsed.filter(isStoredParley).map(ensureParleyDate) : []
}

function readStoredResults(uid: string | null): Record<string, ParleyResultRecord> {
  try {
    const parsed = readStoredJson(uid, 'results')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}

    const results: Record<string, ParleyResultRecord> = {}
    for (const [id, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue
      const record = value as Partial<ParleyResultRecord>
      if (record.status !== 'ganado' && record.status !== 'perdido') continue
      if (
        !Number.isFinite(record.stake) ||
        !Number.isFinite(record.payout) ||
        !Number.isFinite(record.profit)
      ) {
        continue
      }

      results[id] = {
        status: record.status,
        stake: Math.max(0, Math.round(record.stake as number)),
        payout: Math.max(0, Math.round(record.payout as number)),
        profit: Math.round(record.profit as number),
        updatedAt:
          typeof record.updatedAt === 'string'
            ? record.updatedAt
            : new Date().toISOString(),
        origen: record.origen === 'auto' ? 'auto' : 'manual',
        detalle: typeof record.detalle === 'string' ? record.detalle : undefined,
      }
    }
    return results
  } catch {
    return {}
  }
}

function clearLegacyManualLocks() {
  try {
    window.localStorage.removeItem(LEGACY_MANUAL_RESULTS_STORAGE_KEY)
  } catch {
    // Sin acceso a localStorage: no hay nada que limpiar.
  }
}

interface AppProps {
  /** Botones de cuenta (Administrar usuarios, Cerrar sesión) para la cabecera. */
  headerActions?: ReactNode
  /** Usuario autenticado: sus parleys y resultados se sincronizan en Firestore. */
  uid?: string | null
}

/**
 * Resultado liquidado de un parley (marcadores finales + marcas manuales),
 * o null si sigue pendiente. Las patas nulas pagan a 1.00.
 */
function settlementRecord(
  parley: Parley,
  finals: ReadonlyMap<string, FinalScore>,
  stake: number,
): ParleyResultRecord | null {
  const settlement = evaluateParley(parley.legs, finals)
  if (settlement.status === 'pendiente') return null
  const payout = calculateParleyPayout(settledLegs(parley.legs, settlement), stake)
  const won = settlement.status === 'ganado'
  return {
    status: settlement.status,
    stake: payout.stake,
    payout: won ? payout.payout : 0,
    profit: won ? payout.profit : -payout.stake,
    updatedAt: new Date().toISOString(),
    origen: 'auto',
    detalle: settlement.detail,
  }
}

function App({ headerActions, uid = null }: AppProps) {
  const [filters, setFilters] = useState<ParleyFilters>(DEFAULT_FILTERS)
  const [stakeInput, setStakeInput] = useState(readStoredStake)
  const [customParleys, setCustomParleys] = useState<Parley[]>(() => readStoredCustomParleys(uid))
  const [results, setResults] = useState<Record<string, ParleyResultRecord>>(() =>
    readStoredResults(uid),
  )
  // Parleys y "Rendimiento registrado" iguales en celular y PC (Firestore).
  const cloudSync = useCloudParleys({
    uid,
    parleys: customParleys,
    results,
    setParleys: setCustomParleys,
    setResults,
    onFirstSync: clearLegacyStorage,
  })
  const [settlementTick, setSettlementTick] = useState(0)
  // Día actual en Colombia: cambia solo a medianoche y reacomoda las listas.
  const [todayKey, setTodayKey] = useState(() => bogotaDateKey(Date.now()))
  const [dayView, setDayView] = useState<ParleyDayView>('hoy')
  // Días anteriores: todos o un día exacto (YYYY-MM-DD o 'sin-fecha').
  const [pastDay, setPastDay] = useState<string>(ALL_PAST_DAYS)
  const [legStates, setLegStates] = useState<ReadonlyMap<string, LegMatchState>>(() => new Map())
  const [reevaluating, setReevaluating] = useState(false)
  const [reevaluationNote, setReevaluationNote] = useState<string | null>(null)
  const [sportsData, setSportsData] = useState<SportsDataSnapshot | null>(null)
  const [loadingSportsData, setLoadingSportsData] = useState(true)
  const [dataVersion, setDataVersion] = useState(0)
  const [ticketLegs, setTicketLegs] = useState<TicketLegRef[]>([])
  const [ticketRequest, setTicketRequest] = useState<BuilderTicketRequest | null>(null)
  // Cada vez que el centro de partidos recibe resultados finales nuevos se
  // vuelve a evaluar la liquidación automática.
  const handleFinishedScores = useCallback(() => setSettlementTick((value) => value + 1), [])
  const handleTicketChange = useCallback((legs: TicketLegRef[]) => setTicketLegs(legs), [])
  // "Armar parley con selección": partidos marcados a mano (2 o más).
  const [pickedMatches, setPickedMatches] = useState<MatchRef[]>([])
  const [buildingPicked, setBuildingPicked] = useState(false)

  // Carga inicial y recargas manuales de la fuente deportiva.
  useEffect(() => {
    let active = true
    loadSportsData({ force: dataVersion > 0 })
      .then((snapshot) => {
        if (!active) return
        setSportsData(snapshot)
        setLoadingSportsData(false)
      })
      .catch(() => {
        if (active) setLoadingSportsData(false)
      })
    return () => {
      active = false
    }
  }, [dataVersion])

  // Solo selecciones reales de la API: nunca partidos de ejemplo sin fecha.
  const availableSelections = useMemo(
    () => (sportsData?.selections ?? []).filter((selection) => selection.esDatoReal),
    [sportsData],
  )
  const builderKey = sportsData ? `real-${sportsData.realCount}` : 'inicial'
  const sourceLabel =
    loadingSportsData && !sportsData
      ? 'Cargando fuente deportiva…'
      : availableSelections.length > 0
        ? `${availableSelections.length} selecciones reales de la API`
        : 'Sin cuotas reales en este momento'

  const updateFilters = (patch: Partial<ParleyFilters>) => {
    setFilters((current) => ({ ...current, ...patch }))
  }

  const resetFilters = () => setFilters(DEFAULT_FILTERS)

  // Cada parley nuevo queda fechado con el día de su jornada (hora de Colombia).
  function addCustomParley(parley: Parley) {
    const stamped = stampParley(parley)
    setCustomParleys((current) => [stamped, ...current])
    setFilters(DEFAULT_FILTERS)
    setDayView(parleyDayView(stamped, bogotaDateKey(Date.now())))
  }

  function addGeneratedParleys(parleys: Parley[]) {
    if (parleys.length === 0) return
    const now = Date.now()
    const stamped = parleys.map((parley) => stampParley(parley, now))
    setCustomParleys((current) => [...stamped, ...current])
    // Muestra la pestaña donde quedaron (hoy si alguno es de hoy; si no, mañana).
    const today = bogotaDateKey(now)
    const views = stamped.map((parley) => parleyDayView(parley, today))
    changeDayView(views.includes('hoy') ? 'hoy' : (views[0] ?? 'hoy'))
  }

  // Al generar se consulta la fuente: la caché de sesión evita peticiones repetidas.
  async function requestSelections() {
    const snapshot = await loadSportsData()
    setSportsData(snapshot)
    setLoadingSportsData(false)
    return snapshot.selections
  }

  function requestTicket(selection: ParleyLeg, action: BuilderTicketRequest['action']) {
    setTicketRequest((current) => ({
      selection,
      action,
      nonce: (current?.nonce ?? 0) + 1,
    }))
  }

  /** Carga una propuesta del modo respaldo (cuotas estimadas) en "Armar parley". */
  function loadProposal(legs: ParleyLeg[]) {
    if (legs.length === 0) return
    setTicketRequest((current) => ({
      selection: legs[0],
      action: 'load',
      legs,
      nonce: (current?.nonce ?? 0) + 1,
    }))
    window.setTimeout(scrollToBuilder, 50)
  }

  const pickedKeys = useMemo(() => new Set(pickedMatches.map(matchKeyOf)), [pickedMatches])
  const pickedInScope = pickedMatches.filter((ref) => filters.sport === 'todos' || ref.sport === filters.sport)
  const pickedHidden = pickedMatches.length - pickedInScope.length

  function togglePickedMatch(ref: MatchRef) {
    const key = matchKeyOf(ref)
    setPickedMatches((current) =>
      current.some((item) => matchKeyOf(item) === key)
        ? current.filter((item) => matchKeyOf(item) !== key)
        : [...current, ref],
    )
  }

  function clearPickedMatches() {
    setPickedMatches([])
  }

  /** Arma el ticket con una pata automática por cada partido marcado. */
  async function buildFromPicked() {
    if (pickedInScope.length < 2 || buildingPicked) return
    setBuildingPicked(true)
    try {
      const ticket = await buildAutoTicket(pickedInScope, availableSelections, loadMatchDetail, 4500, (ref, detail) =>
        loadResearch(ref, { detail, selections: availableSelections }),
      )
      if (ticket.legs.length === 0) return
      const estimated = ticket.legs.length - ticket.realCount
      const details = [
        ticket.realCount > 0 ? `${ticket.realCount} con cuota real` : null,
        estimated > 0 ? `${estimated} con cuota estimada · editable` : null,
        ticket.researchedCount > 0
          ? `${ticket.researchedCount} con investigación previa (forma, goles, tabla y H2H)`
          : null,
      ].filter(Boolean)
      const skippedNote = ticket.skipped > 0 ? ` (${ticket.skipped} sin datos suficientes)` : ''
      const message = `Parley armado con ${ticket.legs.length} partido${ticket.legs.length === 1 ? '' : 's'}: ${details.join(', ')}${skippedNote}. Cambia el mercado de cada pata o edita la cuota antes de guardar.`
      setTicketRequest((current) => ({
        selection: ticket.legs[0],
        action: 'load',
        legs: ticket.legs,
        alternatives: ticket.alternatives,
        message,
        nonce: (current?.nonce ?? 0) + 1,
      }))
      window.setTimeout(scrollToBuilder, 50)
    } finally {
      setBuildingPicked(false)
    }
  }

  const pickProps = {
    pickedKeys,
    pickedCount: pickedInScope.length,
    pickedHidden,
    buildingPicked,
    onTogglePick: togglePickedMatch,
    onClearPicks: clearPickedMatches,
    onBuildPicked: () => void buildFromPicked(),
  }

  function scrollToParleys() {
    document.getElementById('parleys-del-dia')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function scrollToBuilder() {
    document.getElementById('armar-parley')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function refreshSportsData() {
    setLoadingSportsData(true)
    setDataVersion((current) => current + 1)
  }

  /**
   * Ajusta la cuota de una pata estimada o manual de un parley guardado (la
   * cuota real de la API no se edita). El nivel se recalcula con la cuota
   * total y el cambio se sincroniza con Firestore.
   */
  function updateLegOdds(parley: Parley, legId: string, odds: number) {
    if (!Number.isFinite(odds) || odds <= 1) return
    setCustomParleys((current) =>
      current.map((item) =>
        item.id !== parley.id
          ? item
          : {
              ...item,
              legs: item.legs.map((leg) =>
                leg.id === legId && !leg.esDatoReal && leg.cuotaManual ? { ...leg, odds } : leg,
              ),
            },
      ),
    )
  }

  /**
   * Respaldo manual: marca una pata como Ganada / Perdida / Nula (o la
   * devuelve a Pendiente con null) cuando ningún feed confirma el resultado.
   * Recalcula el parley (retorno y ganancia en COP) y se sincroniza con
   * Firestore. Un parley cerrado a mano completo no se toca.
   */
  function setLegManualStatus(parley: Parley, legId: string, status: LegManualStatus | null) {
    const legs = parley.legs.map((leg) => {
      if (leg.id !== legId) return leg
      const next = { ...leg }
      if (status) {
        next.estadoManual = status
        next.estadoManualAt = new Date().toISOString()
      } else {
        delete next.estadoManual
        delete next.estadoManualAt
      }
      return next
    })
    setCustomParleys((current) => current.map((item) => (item.id === parley.id ? { ...item, legs } : item)))
    const existing = results[parley.id]
    if (existing && existing.origen !== 'auto') return
    const record = settlementRecord({ ...parley, legs }, knownFinals.current, existing?.stake ?? stake)
    setResults((current) => {
      const previous = current[parley.id]
      if (previous && previous.origen !== 'auto') return current
      const next = { ...current }
      if (record) next[parley.id] = record
      else delete next[parley.id]
      return next
    })
    setSettlementTick((value) => value + 1)
  }

  /** Elimina el parley y su resultado (se borra también de la nube). */
  function deleteParley(parley: Parley) {
    setCustomParleys((current) => current.filter((item) => item.id !== parley.id))
    setResults((current) => {
      if (!(parley.id in current)) return current
      const next = { ...current }
      delete next[parley.id]
      return next
    })
  }

  function handleResultChange(parley: Parley, status: ParleyResultStatus) {
    // Ganado/Perdido a mano quedan como cierre manual y bloquean la
    // liquidación automática. Volver a "Pendiente" lo devuelve a automático.
    if (status === 'pendiente') setSettlementTick((value) => value + 1)
    setResults((current) => {
      if (status === 'pendiente') {
        if (!(parley.id in current)) return current
        const next = { ...current }
        delete next[parley.id]
        return next
      }

      const payout = calculateParleyPayout(parley.legs, stake)
      const won = status === 'ganado'
      return {
        ...current,
        [parley.id]: {
          status,
          stake: payout.stake,
          payout: won ? payout.payout : 0,
          profit: won ? payout.profit : -payout.stake,
          updatedAt: new Date().toISOString(),
          origen: 'manual',
        },
      }
    })
  }

  const parsedStake = Number.parseFloat(stakeInput)
  const stake = Number.isFinite(parsedStake) && parsedStake > 0 ? parsedStake : 0

  // Solo parleys del usuario con partidos reales: los de ejemplo y los armados
  // con datos de respaldo (sin fecha) no se muestran.
  const allParleys = useMemo(
    () => customParleys.filter((parley) => !parley.legs.some(isFallbackLeg)),
    [customParleys],
  )

  useEffect(() => {
    const timer = window.setInterval(() => setTodayKey(bogotaDateKey(Date.now())), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  // Separación por día de jornada: los de hoy, los de días siguientes y los de
  // días anteriores (jugados o vencidos) nunca se mezclan en la misma lista.
  const parleysByView = useMemo(() => {
    const buckets: Record<ParleyDayView, Parley[]> = { hoy: [], proximos: [], anteriores: [] }
    for (const parley of allParleys) buckets[parleyDayView(parley, todayKey)].push(parley)
    return buckets
  }, [allParleys, todayKey])

  // Días con parleys de la pestaña (anteriores: más reciente primero;
  // próximos: más cercano primero) para el selector de día exacto.
  const dayOptions = useMemo(() => {
    if (dayView === 'hoy') return []
    const counts = new Map<string, number>()
    for (const parley of parleysByView[dayView]) {
      const key = parleyDayKey(parley)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts.entries()].map(([key, count]) => ({ key, count }))
  }, [dayView, parleysByView])

  // Día exacto elegido (en el selector de la lista o en el del centro de
  // partidos). Se respeta aunque no tenga parleys (estado vacío de esa fecha);
  // solo vale si pertenece a la pestaña activa.
  const activePastDay =
    pastDay === ALL_PAST_DAYS ||
    (dayView === 'anteriores' && (pastDay === NO_DATE_KEY || pastDay < todayKey)) ||
    (dayView === 'proximos' && pastDay !== NO_DATE_KEY && pastDay > todayKey)
      ? pastDay
      : ALL_PAST_DAYS
  const pickerOptions = useMemo(() => {
    const options =
      activePastDay === ALL_PAST_DAYS || dayOptions.some((option) => option.key === activePastDay)
        ? dayOptions
        : [...dayOptions, { key: activePastDay, count: 0 }]
    const sign = dayView === 'proximos' ? 1 : -1
    return [...options].sort((x, y) =>
      x.key === NO_DATE_KEY ? 1 : y.key === NO_DATE_KEY ? -1 : sign * x.key.localeCompare(y.key),
    )
  }, [dayOptions, activePastDay, dayView])

  // Solo sale del grupo de su pestaña (un día anterior nunca incluye los de
  // hoy) y un día sin parleys queda vacío, sin respaldo a otra lista.
  const viewParleys = useMemo(() => {
    const own = parleysByView[dayView].filter((parley) => parleyDayView(parley, todayKey) === dayView)
    return dayView === 'hoy' || activePastDay === ALL_PAST_DAYS ? own : parleysOfDay(own, activePastDay)
  }, [dayView, activePastDay, parleysByView, todayKey])

  /** Lleva la lista de parleys a un día concreto (YYYY-MM-DD, hora de Colombia). */
  const showParleysOfDay = useCallback(
    (dayKey: string) => {
      if (dayKey === todayKey) {
        setDayView('hoy')
        setPastDay(ALL_PAST_DAYS)
      } else {
        setDayView(dayKey < todayKey ? 'anteriores' : 'proximos')
        setPastDay(dayKey)
      }
    },
    [todayKey],
  )

  // Cambiar de pestaña a mano muestra todos sus días.
  function changeDayView(view: ParleyDayView) {
    setDayView(view)
    setPastDay(ALL_PAST_DAYS)
  }

  const filteredParleys = useMemo(
    () => filterParleys(viewParleys, filters),
    [viewParleys, filters],
  )

  // Para los contadores del hero: respeta deporte y búsqueda, no el riesgo.
  const scopeParleys = useMemo(
    () => filterParleys(viewParleys, { ...filters, risk: 'todos' }),
    [viewParleys, filters],
  )

  const riskCounts = useMemo(() => countByRisk(scopeParleys), [scopeParleys])
  const sections = useMemo(() => groupByRisk(filteredParleys), [filteredParleys])

  // Días anteriores: agrupados por fecha, del más reciente al más antiguo.
  const pastDays = useMemo(() => {
    if (dayView !== 'anteriores') return []
    const days = new Map<string, Parley[]>()
    for (const parley of filteredParleys) {
      const key = parleyDayKey(parley)
      days.set(key, [...(days.get(key) ?? []), parley])
    }
    return [...days.entries()]
      .sort(([a], [b]) => (a === NO_DATE_KEY ? 1 : b === NO_DATE_KEY ? -1 : b.localeCompare(a)))
      .map(([key, parleys]) => ({ key, parleys, sections: groupByRisk(parleys) }))
  }, [dayView, filteredParleys])

  useEffect(() => {
    const value = Number.parseFloat(stakeInput)
    if (!Number.isFinite(value) || value <= 0) return
    try {
      window.localStorage.setItem(STAKE_STORAGE_KEY, stakeInput)
    } catch {
      // Sin persistencia si el navegador la bloquea.
    }
  }, [stakeInput])

  useEffect(() => {
    try {
      window.localStorage.setItem(userStorageKeys(uid).parleys, JSON.stringify(customParleys))
    } catch {
      // Sin persistencia si el navegador la bloquea.
    }
  }, [customParleys, uid])

  useEffect(() => {
    try {
      window.localStorage.setItem(userStorageKeys(uid).results, JSON.stringify(results))
    } catch {
      // Sin persistencia si el navegador la bloquea.
    }
  }, [results, uid])

  useEffect(clearLegacyManualLocks, [])

  // Patas guardadas por versiones anteriores sin hora de inicio: se completa
  // su hora y liga reales con el calendario de ESPN para poder liquidarlas.
  // Al guardarse, el efecto de liquidación las evalúa como cualquier otra.
  const legacyAttempt = useRef<string>('')
  useEffect(() => {
    const legacy = customParleys.filter((parley) => parley.legs.some(isLegacyRealLeg))
    if (legacy.length === 0) return
    const signature = `${settlementTick >> 2}|${legacy.map((parley) => parley.id).join(',')}`
    if (legacyAttempt.current === signature) return
    legacyAttempt.current = signature
    // Sin cancelar: solo completa patas que sigan sin hora, así que aplicar
    // un resultado tardío es seguro.
    resolveLegacyLegs(legacy)
      .then((backfill) => {
        if (backfill.size === 0) return
        setCustomParleys((current) =>
          current.map((parley) => {
            if (!parley.legs.some((leg) => backfill.has(`${parley.id}|${leg.id}`))) return parley
            return {
              ...parley,
              legs: parley.legs.map((leg) => {
                const found = backfill.get(`${parley.id}|${leg.id}`)
                return found && !leg.inicio ? { ...leg, inicio: found.inicio, ligaKey: leg.ligaKey ?? found.ligaKey } : leg
              }),
            }
          }),
        )
      })
      .catch(() => {
        // Sin calendario: las patas siguen pendientes y se reintenta luego.
      })
  }, [customParleys, settlementTick])

  // Valores actuales para la liquidación automática (async) sin relanzarla.
  const settlementState = useRef({ results, stake, parleys: allParleys })
  useEffect(() => {
    settlementState.current = { results, stake, parleys: allParleys }
  }, [results, stake, allParleys])
  /** Todos los marcadores finales confirmados en esta sesión (nunca se descartan). */
  const knownFinals = useRef(new Map<string, FinalScore>())
  const settlementInFlight = useRef<Promise<number> | null>(null)
  const settlementRerun = useRef(false)

  /**
   * Aplica estados y resultados finales. Es monótono: nunca descarta un
   * marcador final (aunque venga de una consulta anterior) ni pisa un parley
   * ya liquidado o cerrado a mano. Devuelve cuántos parleys liquidó.
   */
  const applySettlement = useCallback(
    (states: ReadonlyMap<string, LegMatchState>, finals: ReadonlyMap<string, FinalScore>): number => {
      setLegStates((current) => {
        const next = new Map(current)
        for (const [key, state] of states) {
          if (current.get(key)?.status === 'finished' && state.status !== 'finished') continue
          next.set(key, state)
        }
        return next
      })

      for (const [key, final] of finals) knownFinals.current.set(key, final)

      const latest = settlementState.current
      const updates: Record<string, ParleyResultRecord> = {}
      let count = 0
      for (const parley of latest.parleys) {
        const existing = latest.results[parley.id]
        // Cerrado a mano (Ganado/Perdido del parley completo): no se toca.
        if (existing && existing.origen !== 'auto') continue
        if (!parley.legs.some(isSettleableLeg) && !parley.legs.some((leg) => leg.estadoManual)) continue
        const record = settlementRecord(parley, knownFinals.current, existing?.stake ?? latest.stake)
        // Pendiente: nunca borra un resultado (los datos pueden ser parciales).
        if (!record) continue
        if (existing && existing.status === record.status && existing.payout === record.payout) continue
        updates[parley.id] = record
        if (!existing) count += 1
      }
      if (Object.keys(updates).length > 0) {
        // Se marca de inmediato para que otra pasada no lo cuente dos veces.
        latest.results = { ...latest.results, ...updates }
        setResults((current) => {
          const next = { ...current }
          for (const [id, record] of Object.entries(updates)) {
            if (next[id] && next[id].origen !== 'auto') continue
            next[id] = record
          }
          return next
        })
      }
      return count
    },
    [],
  )

  /**
   * Sincroniza el estado de cada pata con los marcadores y liquida los
   * parleys con resultados finales confirmados. Los resultados de ESPN se
   * aplican apenas llegan (sin esperar a los respaldos lentos) y las pasadas
   * se encadenan en vez de descartarse. Devuelve cuántos parleys liquidó.
   */
  const runSettlement = useCallback(
    async (force: boolean): Promise<number> => {
      if (settlementInFlight.current && !force) {
        settlementRerun.current = true
        return settlementInFlight.current
      }
      const run = (async () => {
        let count = 0
        do {
          settlementRerun.current = false
          const legs = settlementState.current.parleys.flatMap((parley) =>
            parley.legs.filter(isSettleableLeg),
          )
          if (legs.length === 0) break
          const { states, finals } = await fetchLegStates(legs, {
            force,
            onProgress: (partial) => {
              count += applySettlement(partial.states, partial.finals)
            },
          })
          count += applySettlement(states, finals)
          force = false
        } while (settlementRerun.current)
        return count
      })()
      settlementInFlight.current = run
      try {
        return await run
      } finally {
        if (settlementInFlight.current === run) settlementInFlight.current = null
      }
    },
    [applySettlement],
  )

  // Al cargar, al cambiar los parleys y en cada refresco de marcadores.
  useEffect(() => {
    runSettlement(false).catch(() => {
      // Sin resultados: los parleys siguen pendientes.
    })
  }, [allParleys, settlementTick, runSettlement])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setSettlementTick((value) => value + 1)
    }, SETTLEMENT_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [])

  // Patas en juego: su estado se refresca cada 30 s.
  const hasLiveLegs = useMemo(
    () => [...legStates.values()].some((state) => state.status === 'live'),
    [legStates],
  )
  useEffect(() => {
    if (!hasLiveLegs) return
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') setSettlementTick((value) => value + 1)
    }, LIVE_LEGS_POLL_MS)
    return () => window.clearTimeout(timer)
  }, [hasLiveLegs, legStates])

  async function reevaluateNow() {
    setReevaluating(true)
    try {
      const count = await runSettlement(true)
      const time = timeFormatter.format(new Date())
      setReevaluationNote(
        count > 0
            ? `${time} · ${count} ${count === 1 ? 'parley liquidado' : 'parleys liquidados'}`
            : `${time} · sin cambios`,
      )
    } catch {
      setReevaluationNote('No se pudieron consultar los marcadores')
    } finally {
      setReevaluating(false)
    }
  }

  const autoNotes = useMemo(() => {
    const notes: Record<string, string> = {}
    for (const [id, record] of Object.entries(results)) {
      if (record.origen === 'auto') notes[id] = record.detalle ?? 'Resultados finalizados'
    }
    return notes
  }, [results])

  // Montos del parley ya cerrado: los registrados con su resultado, no el monto actual.
  const recordedStakes = useMemo(() => {
    const stakes: Record<string, number> = {}
    for (const [id, record] of Object.entries(results)) stakes[id] = record.stake
    return stakes
  }, [results])

  // Retorno de los parleys ganados ya liquidados (las patas nulas pagan 1.00).
  const recordedPayouts = useMemo(() => {
    const payouts: Record<string, number> = {}
    for (const [id, record] of Object.entries(results)) if (record.status === 'ganado') payouts[id] = record.payout
    return payouts
  }, [results])

  const resultStatuses = useMemo(() => {
    const statuses: Record<string, ParleyResultStatus> = {}
    for (const [id, record] of Object.entries(results)) {
      statuses[id] = record.status
    }
    return statuses
  }, [results])

  return (
    // overflow-x-hidden: en celular nada puede empujar la página a lo ancho.
    <div className="relative min-h-screen overflow-x-hidden supports-[overflow:clip]:overflow-x-clip">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[420px] bg-gradient-to-b from-acid/[0.035] to-transparent"
      />

      <div className="relative z-10 flex min-h-screen min-w-0 flex-col">
        <Header
          filters={filters}
          onFiltersChange={updateFilters}
          stakeInput={stakeInput}
          onStakeChange={setStakeInput}
          resultCount={filteredParleys.length}
          totalCount={viewParleys.length}
          actions={headerActions}
        />

        <main className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-3 pb-4 break-words sm:px-6">
          <Hero
            counts={riskCounts}
            activeRisk={filters.risk}
            onRiskChange={(risk) => updateFilters({ risk })}
            totalParleys={viewParleys.length}
            sourceLabel={sourceLabel}
          />

          <PerformanceBar results={results} />
          <CloudSyncNote state={cloudSync} />

          <DataSourceNotice
            snapshot={sportsData}
            loading={loadingSportsData}
            onRefresh={refreshSportsData}
          />

          <MatchCenter
            selections={availableSelections}
            sport={filters.sport}
            ticketLegs={ticketLegs}
            onTicketRequest={requestTicket}
            onOpenBuilder={scrollToBuilder}
            onFinishedScores={handleFinishedScores}
            onDayChange={showParleysOfDay}
            onShowDayParleys={scrollToParleys}
            {...pickProps}
          />

          <DailyGenerator
            selections={availableSelections}
            existingParleys={allParleys}
            sport={filters.sport}
            risk={filters.risk}
            onRequestSelections={requestSelections}
            onGenerate={addGeneratedParleys}
            stake={stake}
            onLoadProposal={loadProposal}
          />

          <ParleyBuilder
            key={builderKey}
            stake={stake}
            selections={availableSelections}
            sport={filters.sport}
            onAdd={addCustomParley}
            ticketRequest={ticketRequest}
            onTicketChange={handleTicketChange}
            {...pickProps}
          />

          <div className="mt-7 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line/60 pb-3">
            <p className="text-sm text-slate-400" aria-live="polite">
              <span className="font-display text-base font-bold text-white">
                {filteredParleys.length}
              </span>{' '}
              {filteredParleys.length === 1 ? 'parley encontrado' : 'parleys encontrados'}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] text-slate-400">
              <button
                type="button"
                onClick={reevaluateNow}
                disabled={reevaluating}
                title="Consulta ahora los marcadores y liquida los parleys con resultados finales"
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[11.5px] font-semibold text-slate-200 transition hover:border-white/25 hover:text-white focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none disabled:opacity-60"
              >
                <RefreshIcon className={`h-3.5 w-3.5 ${reevaluating ? 'animate-spin' : ''}`} />
                Reevaluar parleys ahora
              </button>
              {reevaluationNote ? (
                <span aria-live="polite" className="text-slate-400">
                  {reevaluationNote}
                </span>
              ) : null}
              <span className="h-3 w-px bg-line" aria-hidden="true" />
              <span>
                {stake > 0
                  ? `Monto base: ${formatCurrency(stake)} COP`
                  : 'Define un monto base en COP'}
              </span>
              <span className="h-3 w-px bg-line" aria-hidden="true" />
              <span>Ordenado por riesgo y cuota</span>
            </div>
          </div>

          <div id="parleys-del-dia" className="scroll-mt-4" aria-hidden="true" />
          <DayViewTabs
            value={dayView}
            counts={{
              hoy: parleysByView.hoy.length,
              proximos: parleysByView.proximos.length,
              anteriores: parleysByView.anteriores.length,
            }}
            onChange={changeDayView}
          />

          {dayView !== 'hoy' && pickerOptions.length > 0 ? (
            <PastDayPicker
              value={activePastDay}
              options={pickerOptions}
              todayKey={todayKey}
              onChange={setPastDay}
            />
          ) : null}

          <div className="mt-6">
            {viewParleys.length === 0 ? (
              dayView !== 'hoy' && activePastDay !== ALL_PAST_DAYS ? (
                <EmptyState
                  title={`Sin parleys · ${pastDayLabel(activePastDay, todayKey)}`}
                  message="No hay parleys guardados ni generados en esta fecha. Los de hoy están en la pestaña Hoy."
                />
              ) : (
                <EmptyState
                  title={DAY_VIEW_EMPTY[dayView].title}
                  message={DAY_VIEW_EMPTY[dayView].message}
                />
              )
            ) : sections.length === 0 ? (
              <EmptyState onReset={resetFilters} />
            ) : dayView === 'anteriores' ? (
              pastDays.map((day) => (
                <section
                  key={day.key}
                  aria-label={`Parleys del ${day.key}`}
                  className="mt-10 first:mt-0"
                >
                  <h2 className="mb-5 flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-line/60 pb-2 text-[15px] font-semibold text-white">
                    {pastDayLabel(day.key, todayKey)}
                    <span className="font-mono text-[11px] font-normal text-slate-400">
                      {day.parleys.length} {day.parleys.length === 1 ? 'parley' : 'parleys'}
                      {' · '}
                      {pastDayTally(day.parleys, resultStatuses)}
                    </span>
                  </h2>
                  {day.sections.map((section) => (
                    <RiskSection
                      key={section.meta.id}
                      idSuffix={day.key}
                      level={section.meta.id}
                      parleys={section.parleys}
                      stake={stake}
                      recordedStakes={recordedStakes}
                      recordedPayouts={recordedPayouts}
                      results={resultStatuses}
                      autoNotes={autoNotes}
                      legStates={legStates}
                      onResultChange={handleResultChange}
                      onDelete={deleteParley}
                      onLegOddsChange={updateLegOdds}
                      onLegManualStatus={setLegManualStatus}
                      todayKey={todayKey}
                    />
                  ))}
                </section>
              ))
            ) : (
              sections.map((section) => (
                <RiskSection
                  key={section.meta.id}
                  level={section.meta.id}
                  parleys={section.parleys}
                  stake={stake}
                  recordedStakes={recordedStakes}
                  recordedPayouts={recordedPayouts}
                  results={resultStatuses}
                  autoNotes={autoNotes}
                  legStates={legStates}
                  onResultChange={handleResultChange}
                  onDelete={deleteParley}
                  onLegOddsChange={updateLegOdds}
                  onLegManualStatus={setLegManualStatus}
                  todayKey={todayKey}
                />
              ))
            )}
          </div>
        </main>

        <Footer />
      </div>
    </div>
  )
}

/** Fecha de jornada y nivel según la cuota total, guardados con el parley. */
function stampParley(parley: Parley, now = Date.now()): Parley {
  const dated = stampParleyDate(parley, now)
  return { ...dated, nivel: dated.nivel ?? parleyRiskAssignment(dated).level }
}

const DAY_VIEW_LABEL: Record<ParleyDayView, string> = {
  hoy: 'Hoy',
  proximos: 'Próximos días',
  anteriores: 'Días anteriores',
}

const DAY_VIEW_EMPTY: Record<ParleyDayView, { title: string; message: string }> = {
  hoy: {
    title: 'Sin parleys para hoy',
    message: 'Genera el parley del día o arma uno con los partidos de hoy. Los de otros días están en sus pestañas.',
  },
  proximos: {
    title: 'Sin parleys para los próximos días',
    message: 'Aquí aparecen los parleys armados con partidos de mañana en adelante.',
  },
  anteriores: {
    title: 'Sin parleys de días anteriores',
    message: 'Cuando termine la jornada, los parleys de hoy pasan aquí con su fecha y resultado.',
  },
}

const ALL_PAST_DAYS = 'todos'

/** "Ayer · Lun 14 dic" o "Sáb 12 dic" (fecha real, hora de Colombia). */
function pastDayLabel(key: string, todayKey: string): string {
  if (key === NO_DATE_KEY) return 'Fecha sin confirmar'
  const relative = formatParleyDay(key, todayKey)
  return relative === 'Ayer' || relative === 'Mañana' ? `${relative} · ${formatShortDay(key)}` : formatShortDay(key)
}

/** Selector de un día anterior exacto (hora de Colombia). */
function PastDayPicker({
  value,
  options,
  todayKey,
  onChange,
}: {
  value: string
  options: { key: string; count: number }[]
  todayKey: string
  onChange: (day: string) => void
}) {
  const total = options.reduce((sum, option) => sum + option.count, 0)
  const items = [{ key: ALL_PAST_DAYS, count: total }, ...options]
  return (
    <div
      role="group"
      aria-label="Elegir un día"
      className="mt-3 flex max-w-full min-w-0 flex-wrap items-center gap-1.5"
    >
      <span className="mr-0.5 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">Día</span>
      {items.map((item) => {
        const active = value === item.key
        const label = item.key === ALL_PAST_DAYS ? 'Todos' : pastDayLabel(item.key, todayKey)
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.key)}
            title={item.key === ALL_PAST_DAYS || item.key === NO_DATE_KEY ? undefined : item.key}
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium whitespace-nowrap transition-all focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
              active
                ? 'border-acid/45 bg-acid/[0.12] text-white pill-glow'
                : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/15 hover:text-slate-200'
            }`}
          >
            {label}
            <span className={`font-mono text-[10.5px] tabular-nums ${active ? 'text-acid' : 'text-slate-500'}`}>
              {item.count}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function pastDayTally(parleys: Parley[], statuses: Record<string, ParleyResultStatus>): string {
  let won = 0
  let lost = 0
  for (const parley of parleys) {
    if (statuses[parley.id] === 'ganado') won += 1
    else if (statuses[parley.id] === 'perdido') lost += 1
  }
  const open = parleys.length - won - lost
  return [`${won} ganados`, `${lost} perdidos`, open > 0 ? `${open} sin resultado` : null]
    .filter(Boolean)
    .join(' · ')
}

function DayViewTabs({
  value,
  counts,
  onChange,
}: {
  value: ParleyDayView
  counts: Record<ParleyDayView, number>
  onChange: (view: ParleyDayView) => void
}) {
  const views: ParleyDayView[] = ['hoy', 'proximos', 'anteriores']
  return (
    <div
      role="tablist"
      aria-label="Parleys por día"
      className="mt-5 flex max-w-full min-w-0 flex-wrap items-center gap-1"
    >
      {views.map((view) => {
        const active = value === view
        return (
          <button
            key={view}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(view)}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-semibold whitespace-nowrap transition-all focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
              active
                ? 'border-acid/45 bg-acid/[0.12] text-white pill-glow'
                : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/15 hover:text-slate-200'
            }`}
          >
            {DAY_VIEW_LABEL[view]}
            <span className={`font-mono text-[11px] ${active ? 'text-acid' : 'text-slate-500'}`}>
              {counts[view]}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export default App
