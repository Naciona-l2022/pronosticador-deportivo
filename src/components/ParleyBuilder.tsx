import { useEffect, useMemo, useState } from 'react'
import type { Parley, ParleyLeg, Sport, SportFilter } from '../types'
import { formatCurrency, formatOdds, formatSignedCurrency } from '../utils/format'
import { SPORTS_META, SPORT_ORDER } from '../utils/parley'
import { calculateParley, calculatePayout, getRiskRangeGap } from '../utils/parleyCalculator'
import { SOUTH_AMERICA_ODDS_KEYS } from '../services/matchCenterService'
import { upcomingWindowSelections, type WindowSelection } from '../utils/selectionWindow'
import { addDays, bogotaDateKey, formatLocalTime, formatRelativeKickoff } from '../utils/week'
import { RiskBadge } from './RiskBadge'
import { LegCrest } from './TeamCrest'
import {
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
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
}

export interface TicketLegRef {
  id: string
  sport: Sport
}

export interface BuilderTicketRequest {
  selection: ParleyLeg
  /** 'replace' vacía el ticket y deja solo esta selección (cambio de deporte). */
  action: 'add' | 'remove' | 'replace'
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

function initialBuilderLegs(available: WindowSelection[]): BuilderLeg[] {
  // Se arranca con dos patas reales de partidos distintos que aún no empiezan.
  // Sin partidos reales en la ventana, el ticket empieza vacío (sin relleno).
  const picked: ParleyLeg[] = []
  for (const { selection, started } of available) {
    if (started || picked.some((leg) => leg.event === selection.event)) continue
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

/**
 * Ajuste rápido para una cuota fuera de rango: quitar una pata (si con las
 * demás cae en un rango) o sumar una selección disponible que la lleve a uno.
 */
interface RangeFix {
  kind: 'remove' | 'add'
  leg: ParleyLeg | BuilderLeg
  total: number
}

function findRangeFix(
  legs: BuilderLeg[],
  total: number,
  available: WindowSelection[],
): RangeFix | null {
  const level = (value: number) => calculateParley([{ odds: value }]).riskLevel
  if (legs.length >= 3) {
    for (const leg of legs) {
      const next = total / parseOdds(leg.oddsInput)
      if (level(next)) return { kind: 'remove', leg, total: next }
    }
  }
  const events = new Set(legs.map((leg) => leg.event))
  let best: RangeFix | null = null
  for (const { selection, started } of available) {
    if (started || events.has(selection.event) || selection.odds <= 1) continue
    const next = total * selection.odds
    // La menor cuota que entra en un rango: el ajuste más pequeño posible.
    if (level(next) && (!best || next < best.total)) best = { kind: 'add', leg: selection, total: next }
  }
  return best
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
}: ParleyBuilderProps) {
  // Solo partidos reales de hoy o mañana (hora de Colombia) que no han terminado.
  // Filtro estricto: solo el deporte elegido en la cabecera y la ventana de
  // fechas elegida aquí (hoy y mañana, solo hoy o solo mañana).
  const visibleSports = useMemo<Sport[]>(() => (sport === 'todos' ? SPORT_ORDER : [sport]), [sport])
  const [dayWindow, setDayWindow] = useState<DayWindow>('ambos')
  const visibleSelections = useMemo(
    () =>
      upcomingWindowSelections(selections).filter(
        ({ selection }) =>
          visibleSports.includes(selection.sport) && inDayWindow(selection, dayWindow),
      ),
    [selections, visibleSports, dayWindow],
  )
  const [open, setOpen] = useState(false)
  const [legs, setLegs] = useState<BuilderLeg[]>(() =>
    initialBuilderLegs(visibleSelections),
  )
  const [title, setTitle] = useState('')
  const [lastAdded, setLastAdded] = useState<string | null>(null)
  const [previousSport, setPreviousSport] = useState(sport)
  const [handledNonce, setHandledNonce] = useState(ticketRequest?.nonce ?? 0)

  // Pedidos desde "Partidos del día": se aplican una sola vez por nonce.
  if (ticketRequest && ticketRequest.nonce !== handledNonce) {
    setHandledNonce(ticketRequest.nonce)
    const { selection, action } = ticketRequest
    if (action !== 'remove' && sport !== 'todos' && selection.sport !== sport) {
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
    () => groupSelectionsBySport(visibleSelections, visibleSports),
    [visibleSelections, visibleSports],
  )
  const selectedIds = useMemo(() => new Set(legs.map((leg) => leg.id)), [legs])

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
  const risk = missingOdds > 0 ? null : calculation.riskLevel
  const rangeGap = useMemo(
    () =>
      legs.length > 0 && missingOdds === 0 ? getRiskRangeGap(calculation.totalOdds) : null,
    [legs.length, missingOdds, calculation.totalOdds],
  )
  // Se puede guardar con cualquier cuota válida (≥ 1.01x), también fuera de
  // los tres rangos: el aviso es informativo y el ajuste, opcional.
  const canAdd = legs.length >= 2 && missingOdds === 0 && calculation.totalOdds >= 1.01
  const rangeFix = useMemo(
    () => (rangeGap && legs.length >= 2 ? findRangeFix(legs, calculation.totalOdds, visibleSelections) : null),
    [rangeGap, legs, calculation.totalOdds, visibleSelections],
  )

  function applyRangeFix(fix: RangeFix) {
    if (fix.kind === 'remove') removeLeg(fix.leg.id)
    else addSelection(fix.leg as ParleyLeg)
  }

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
  }

  function removeLeg(id: string) {
    setLegs((current) => current.filter((leg) => leg.id !== id))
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
  }

  function handleAdd() {
    if (!canAdd) return

    const stamp = Date.now()
    const resolvedLegs = legs.map(({ oddsInput, ...leg }, index): ParleyLeg => ({
      ...leg,
      id: `${leg.id}-${stamp}-${index}`,
      odds: parseOdds(oddsInput),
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
      confidence: risk === 'moderada' ? 78 : risk === 'riesgo' ? 64 : risk ? 48 : calculation.totalOdds < 2 ? 80 : 70,
      analysis: `Ticket armado con ${resolvedLegs.length} selecciones y una cuota total de ${formatOdds(
        calculation.totalOdds,
      )}${risk ? '' : ' (fuera de los rangos oficiales, guardado tal como lo armaste)'}. ${
        resolvedLegs.every((leg) => leg.esDatoReal)
          ? 'Cuotas reales de la API al momento de armarlo: pueden cambiar en la casa de apuestas.'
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
    setOpen(false)
  }

  const addLabel =
    legs.length < 2
      ? 'Elige al menos 2 selecciones'
      : missingOdds > 0
        ? `Escribe la cuota de ${missingOdds} ${missingOdds === 1 ? 'pata' : 'patas'}`
      : !risk
        ? `Guardar fuera de rango · ${formatCurrency(payout.payout)}`
        : `Agregar a la lista · ${formatCurrency(payout.payout)}`

  return (
    <div
      id="armar-parley"
      className="mt-6 scroll-mt-28 overflow-hidden rounded-xl border border-line bg-panel"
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
                Partidos reales · hora de Colombia · cuotas de la API
              </p>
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
                        No hay encuentros de {SPORTS_META[sport].label} programados{' '}
                        {DAY_WINDOW_EMPTY[dayWindow]} con cuotas reales disponibles. No se
                        muestran partidos de ejemplo.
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
                        const kickoff = started
                          ? `En juego · desde ${formatLocalTime(selection.inicio as string)}`
                          : formatRelativeKickoff(selection.inicio)

                        return (
                          <button
                            key={selection.id}
                            type="button"
                            onClick={() => addSelection(selection)}
                            disabled={selected}
                            aria-label={`Agregar ${selection.selection}, ${selection.market} ${selection.line}, cuota ${formatOdds(selection.odds)}, ${kickoff ?? ''}`}
                            className={`group flex min-w-0 items-start gap-2 rounded-lg border p-2 text-left transition ${
                              selected
                                ? 'cursor-default border-acid/25 bg-acid/[0.06]'
                                : 'border-line/80 bg-base/40 hover:border-white/20 hover:bg-white/[0.04]'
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
                                <span className="truncate text-slate-500">· {selection.competition}</span>
                              </span>
                              <span className="mt-1 flex items-center gap-1 text-[10.5px] text-slate-400">
                                <span className="truncate">
                                  {selection.market} · {selection.line}
                                </span>
                                <span className="ml-auto shrink-0 rounded border border-emerald-400/25 bg-emerald-400/10 px-1 py-px text-[10px] font-semibold whitespace-nowrap text-emerald-300">
                                  Cuota real
                                </span>
                              </span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="block font-mono text-[11.5px] font-semibold text-slate-200">
                                {formatOdds(selection.odds)}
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
                      className="flex items-center gap-2 rounded-lg border border-line/70 bg-panel p-2"
                    >
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded border border-line/80 bg-white/[0.04] font-mono text-[10.5px] text-slate-400">
                        {index + 1}
                      </span>
                      <LegCrest leg={leg} size="xs" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11.5px] font-semibold text-slate-100">
                          {leg.selection}
                        </p>
                        <p className="truncate text-[10.5px] text-slate-400">
                          {leg.event} · {leg.market} {leg.line}
                        </p>
                        {leg.cuotaManual ? (
                          <p className="truncate text-[10px] text-amber-200/80">
                            Cuota manual · escribe la de tu casa
                          </p>
                        ) : null}
                      </div>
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
                  ) : risk ? (
                    <RiskBadge level={risk} />
                  ) : (
                    <span className="inline-flex rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300">
                      Fuera de rango
                    </span>
                  )}
                  <p className="mt-1 text-[11px] text-slate-400">
                    {legs.length} {legs.length === 1 ? 'selección' : 'selecciones'}
                  </p>
                </div>
              </div>

              {rangeGap ? (
                <div
                  className="mt-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.07] p-2.5"
                  role="status"
                >
                  <p className="text-[11px] font-semibold text-amber-200">
                    Fuera de rango · puedes guardarlo igual
                  </p>
                  {rangeGap.target === 'moderada' ? (
                    <p className="mt-1 text-[11px] leading-snug text-amber-100/80">
                      Faltan{' '}
                      <span className="font-mono font-semibold text-amber-200">
                        {formatOdds(rangeGap.missing)}
                      </span>{' '}
                      para entrar en Moderada (2.00x – 3.00x). Agrega otra pata o
                      sube alguna cuota.
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] leading-snug text-amber-100/80">
                      Sobran{' '}
                      <span className="font-mono font-semibold text-amber-200">
                        {formatOdds(rangeGap.excess ?? 0)}
                      </span>{' '}
                      sobre Moderada (máx. 3.00x) y faltan{' '}
                      <span className="font-mono font-semibold text-amber-200">
                        {formatOdds(rangeGap.missing)}
                      </span>{' '}
                      para Riesgo (5.00x – 10.00x). Ajusta las cuotas para caer en
                      uno de los dos rangos.
                    </p>
                  )}
                  {rangeFix ? (
                    <button
                      type="button"
                      onClick={() => applyRangeFix(rangeFix)}
                      className="mt-2 inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border border-amber-300/30 bg-amber-300/10 px-2.5 py-1 text-left text-xs font-semibold text-amber-100 transition hover:bg-amber-300/20 focus-visible:ring-2 focus-visible:ring-amber-300/50 focus-visible:outline-none"
                    >
                      {rangeFix.kind === 'add' ? (
                        <PlusIcon className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <XIcon className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="min-w-0 break-words">
                        Ajustar: {rangeFix.kind === 'add' ? 'agregar' : 'quitar'}{' '}
                        {rangeFix.leg.selection} ({rangeFix.leg.event}) →{' '}
                        <span className="font-mono">{formatOdds(rangeFix.total)}</span>
                      </span>
                    </button>
                  ) : null}
                  <p className="mt-1.5 text-[10.5px] leading-snug text-amber-100/70">
                    O guárdalo tal como lo armaste: quedará en la sección "Fuera de rango".
                  </p>
                </div>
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
                  <p className="mt-0.5 font-mono text-[11px] font-semibold text-acid">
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
                className="mt-2.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-acid px-3 text-[12px] font-bold text-black transition hover:bg-[#e2ff7a] focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-slate-500"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                {addLabel}
              </button>
              {legs.length < 2 ? (
                <p className="mt-1.5 text-center text-[10.5px] text-slate-400">
                  Agrega 2 o más selecciones y asegura una cuota total desde 2.00x.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
