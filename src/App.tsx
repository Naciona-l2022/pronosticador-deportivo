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
  Parley,
  ParleyFilters,
  ParleyLeg,
  ParleyResultRecord,
  ParleyResultStatus,
} from './types'
import { formatCurrency } from './utils/format'
import { countByRisk, filterParleys, groupByRisk } from './utils/parley'
import { calculateParleyPayout } from './utils/parleyCalculator'
import { evaluateParley, isSettleableLeg, type FinalScore } from './utils/parleySettlement'
import { RefreshIcon } from './components/icons'
import { useCloudParleys, type CloudSyncState } from './hooks/useCloudParleys'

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
  return Array.isArray(parsed) ? parsed.filter(isStoredParley) : []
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

  function addCustomParley(parley: Parley) {
    setCustomParleys((current) => [parley, ...current])
    setFilters(DEFAULT_FILTERS)
  }

  function addGeneratedParleys(parleys: Parley[]) {
    if (parleys.length === 0) return
    setCustomParleys((current) => [...parleys, ...current])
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

  function scrollToBuilder() {
    document.getElementById('armar-parley')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function refreshSportsData() {
    setLoadingSportsData(true)
    setDataVersion((current) => current + 1)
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

  const filteredParleys = useMemo(
    () => filterParleys(allParleys, filters),
    [allParleys, filters],
  )

  // Para los contadores del hero: respeta deporte y búsqueda, no el riesgo.
  const scopeParleys = useMemo(
    () => filterParleys(allParleys, { ...filters, risk: 'todos' }),
    [allParleys, filters],
  )

  const riskCounts = useMemo(() => countByRisk(scopeParleys), [scopeParleys])
  const sections = useMemo(() => groupByRisk(filteredParleys), [filteredParleys])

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

      const latest = settlementState.current
      const updates: Record<string, ParleyResultRecord> = {}
      for (const parley of latest.parleys) {
        // Ya liquidado o cerrado a mano (Ganado/Perdido): no se toca.
        if (parley.id in latest.results) continue
        if (!parley.legs.some(isSettleableLeg)) continue
        const settlement = evaluateParley(parley.legs, finals)
        if (settlement.status === 'pendiente') continue
        const payout = calculateParleyPayout(parley.legs, latest.stake)
        const won = settlement.status === 'ganado'
        updates[parley.id] = {
          status: settlement.status,
          stake: payout.stake,
          payout: won ? payout.payout : 0,
          profit: won ? payout.profit : -payout.stake,
          updatedAt: new Date().toISOString(),
          origen: 'auto',
          detalle: settlement.detail,
        }
      }
      const count = Object.keys(updates).length
      if (count > 0) {
        // Se marca de inmediato para que otra pasada no lo cuente dos veces.
        latest.results = { ...latest.results, ...updates }
        setResults((current) => {
          const next = { ...current }
          for (const [id, record] of Object.entries(updates)) {
            if (!(id in next)) next[id] = record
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

  const resultStatuses = useMemo(() => {
    const statuses: Record<string, ParleyResultStatus> = {}
    for (const [id, record] of Object.entries(results)) {
      statuses[id] = record.status
    }
    return statuses
  }, [results])

  return (
    // overflow-x-hidden: en celular nada puede empujar la página a lo ancho.
    <div className="relative min-h-screen overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[420px] bg-gradient-to-b from-white/[0.025] to-transparent"
      />

      <div className="relative z-10 flex min-h-screen min-w-0 flex-col">
        <Header
          filters={filters}
          onFiltersChange={updateFilters}
          stakeInput={stakeInput}
          onStakeChange={setStakeInput}
          resultCount={filteredParleys.length}
          totalCount={allParleys.length}
          actions={headerActions}
        />

        <main className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-4 pb-4 break-words sm:px-6">
          <Hero
            counts={riskCounts}
            activeRisk={filters.risk}
            onRiskChange={(risk) => updateFilters({ risk })}
            totalParleys={allParleys.length}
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
          />

          <DailyGenerator
            selections={availableSelections}
            existingParleys={allParleys}
            sport={filters.sport}
            risk={filters.risk}
            onRequestSelections={requestSelections}
            onGenerate={addGeneratedParleys}
          />

          <ParleyBuilder
            key={builderKey}
            stake={stake}
            selections={availableSelections}
            sport={filters.sport}
            onAdd={addCustomParley}
            ticketRequest={ticketRequest}
            onTicketChange={handleTicketChange}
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

          <div className="mt-8">
            {sections.length === 0 ? (
              <EmptyState onReset={resetFilters} />
            ) : (
              sections.map((section) => (
                <RiskSection
                  key={section.meta.id}
                  level={section.meta.id}
                  parleys={section.parleys}
                  stake={stake}
                  results={resultStatuses}
                  autoNotes={autoNotes}
                  legStates={legStates}
                  onResultChange={handleResultChange}
                  onDelete={deleteParley}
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

export default App
