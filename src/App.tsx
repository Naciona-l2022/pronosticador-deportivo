import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { exampleSelections as fallbackSelections } from './data/builderSelections'
import { mockParleys } from './data/mockParleys'
import { fetchFinalScores } from './services/matchCenterService'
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
import { evaluateParley, isSettleableLeg } from './utils/parleySettlement'

const STAKE_STORAGE_KEY = 'pronosticador-pro:stake'
const CUSTOM_PARLEYS_STORAGE_KEY = 'pronosticador-pro:custom-parleys'
const RESULTS_STORAGE_KEY = 'pronosticador-pro:results'
/** Parleys que el usuario liquidó o corrigió a mano: la liquidación automática no los toca. */
const MANUAL_RESULTS_STORAGE_KEY = 'pronosticador-pro:results-manual'
/**
 * Cada cuánto se vuelven a buscar resultados finalizados. ESPN es gratis; The
 * Odds API solo se usa en ligas sin ESPN y con caché de 20 min.
 */
const SETTLEMENT_INTERVAL_MS = 2 * 60 * 1000
const DEFAULT_STAKE = '20000'
const DEFAULT_FILTERS: ParleyFilters = { sport: 'todos', risk: 'todos', query: '' }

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

function readStoredCustomParleys(): Parley[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PARLEYS_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isStoredParley) : []
  } catch {
    return []
  }
}

function readStoredResults(): Record<string, ParleyResultRecord> {
  try {
    const raw = window.localStorage.getItem(RESULTS_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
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

function readManualResultIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(MANUAL_RESULTS_STORAGE_KEY) ?? '[]',
    )
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

function App() {
  const [filters, setFilters] = useState<ParleyFilters>(DEFAULT_FILTERS)
  const [stakeInput, setStakeInput] = useState(readStoredStake)
  const [customParleys, setCustomParleys] = useState<Parley[]>(readStoredCustomParleys)
  const [results, setResults] = useState<Record<string, ParleyResultRecord>>(
    readStoredResults,
  )
  const [manualResultIds, setManualResultIds] = useState<string[]>(readManualResultIds)
  const [settlementTick, setSettlementTick] = useState(0)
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

  const availableSelections = sportsData?.selections ?? fallbackSelections
  const builderKey = sportsData
    ? `${sportsData.esDatoReal ? 'real' : 'respaldo'}-${sportsData.realCount}`
    : 'inicial'
  const sourceLabel =
    loadingSportsData && !sportsData
      ? 'Cargando fuente deportiva…'
      : sportsData?.esDatoReal
        ? 'Selecciones de la API deportiva'
        : sportsData?.esMixto
          ? 'Selecciones mixtas: API + respaldo'
          : 'Selecciones simuladas · respaldo local'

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

  function handleResultChange(parley: Parley, status: ParleyResultStatus) {
    // Un cambio manual manda: la liquidación automática ya no toca este parley.
    setManualResultIds((current) =>
      current.includes(parley.id) ? current : [...current, parley.id],
    )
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

  const allParleys = useMemo(
    () => [...customParleys, ...mockParleys],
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
      window.localStorage.setItem(
        CUSTOM_PARLEYS_STORAGE_KEY,
        JSON.stringify(customParleys),
      )
    } catch {
      // Sin persistencia si el navegador la bloquea.
    }
  }, [customParleys])

  useEffect(() => {
    try {
      window.localStorage.setItem(RESULTS_STORAGE_KEY, JSON.stringify(results))
    } catch {
      // Sin persistencia si el navegador la bloquea.
    }
  }, [results])

  useEffect(() => {
    try {
      window.localStorage.setItem(
        MANUAL_RESULTS_STORAGE_KEY,
        JSON.stringify(manualResultIds),
      )
    } catch {
      // Sin persistencia si el navegador la bloquea.
    }
  }, [manualResultIds])

  // Valores actuales para la liquidación automática (async) sin relanzarla.
  const settlementState = useRef({ results, manualResultIds, stake })
  useEffect(() => {
    settlementState.current = { results, manualResultIds, stake }
  }, [results, manualResultIds, stake])

  // Liquidación automática con marcadores finales confirmados.
  useEffect(() => {
    const { results: currentResults, manualResultIds: manualIds } = settlementState.current
    const candidates = allParleys.filter(
      (parley) =>
        !manualIds.includes(parley.id) &&
        !(parley.id in currentResults) &&
        parley.legs.some(isSettleableLeg),
    )
    if (candidates.length === 0) return

    let active = true
    fetchFinalScores(candidates.flatMap((parley) => parley.legs))
      .then((scores) => {
        if (!active || scores.size === 0) return
        const latest = settlementState.current
        const updates: Record<string, ParleyResultRecord> = {}
        for (const parley of candidates) {
          if (latest.manualResultIds.includes(parley.id) || parley.id in latest.results) continue
          const settlement = evaluateParley(parley.legs, scores)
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
        if (Object.keys(updates).length === 0) return
        setResults((current) => {
          const next = { ...current }
          for (const [id, record] of Object.entries(updates)) {
            if (!(id in next)) next[id] = record
          }
          return next
        })
      })
      .catch(() => {
        // Sin resultados: los parleys siguen pendientes.
      })
    return () => {
      active = false
    }
  }, [allParleys, settlementTick])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setSettlementTick((value) => value + 1)
    }, SETTLEMENT_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [])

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
    <div className="relative min-h-screen">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[420px] bg-gradient-to-b from-white/[0.025] to-transparent"
      />

      <div className="relative z-10 flex min-h-screen flex-col">
        <Header
          filters={filters}
          onFiltersChange={updateFilters}
          stakeInput={stakeInput}
          onStakeChange={setStakeInput}
          resultCount={filteredParleys.length}
          totalCount={allParleys.length}
        />

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-4 sm:px-6">
          <Hero
            counts={riskCounts}
            activeRisk={filters.risk}
            onRiskChange={(risk) => updateFilters({ risk })}
            totalParleys={allParleys.length}
            sourceLabel={sourceLabel}
          />

          <PerformanceBar results={results} />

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
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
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
                  onResultChange={handleResultChange}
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
