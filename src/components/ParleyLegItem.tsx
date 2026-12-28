import { useEffect, useState } from 'react'
import type { LegMatchState } from '../services/matchCenterService'
import type { FormResult, LegManualStatus, ParleyLeg } from '../types'
import { formatOdds, formatProbability } from '../utils/format'
import { parseEvent } from '../utils/matches'
import { formatRelativeKickoff } from '../utils/week'
import { alignScore, evaluateLeg } from '../utils/parleySettlement'
import { impliedProbability } from '../utils/parleyCalculator'
import { CalendarIcon, ChevronDownIcon, SportIcon } from './icons'
import { LegCrest } from './TeamCrest'
import { ResearchLine, ResearchPanel } from './ResearchSummary'

interface ParleyLegItemProps {
  leg: ParleyLeg
  index: number
  /** Estado actual del partido según los marcadores sincronizados. */
  matchState?: LegMatchState | null
  /** Permite ajustar la cuota de una pata estimada o manual (nunca la real). */
  onOddsChange?: (odds: number) => void
  /**
   * Respaldo manual: marca la pata como Ganada / Perdida / Nula (null =
   * Pendiente) si ningún feed confirma el resultado.
   */
  onManualStatus?: (status: LegManualStatus | null) => void
}

/** Casilla de cuota editable: se guarda al salir o con Enter si es mayor que 1. */
function OddsEditor({ leg, onCommit }: { leg: ParleyLeg; onCommit: (odds: number) => void }) {
  const [draft, setDraft] = useState(leg.odds > 1 ? leg.odds.toFixed(2) : '')
  const value = Number.parseFloat(draft.replace(',', '.'))
  const valid = Number.isFinite(value) && value > 1
  const commit = () => {
    if (valid && Math.abs(value - leg.odds) >= 0.005) onCommit(Math.round(value * 100) / 100)
    else setDraft(leg.odds > 1 ? leg.odds.toFixed(2) : '')
  }
  return (
    <label
      className={`flex shrink-0 items-center gap-0.5 rounded-md border bg-base/70 px-1.5 py-0.5 focus-within:border-acid/50 ${
        valid ? 'border-sky-400/30' : 'border-amber-400/50'
      }`}
      title={leg.cuotaEstimada ? 'Cuota estimada · editable: escribe la de tu casa' : 'Cuota manual · editable'}
    >
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        aria-label={`Cuota de ${leg.selection} (editable)`}
        aria-invalid={!valid}
        className="w-11 bg-transparent text-right font-mono text-[12px] font-semibold text-white outline-none"
      />
      <span className="font-mono text-[11px] text-slate-400">x</span>
    </label>
  )
}

const FORM_CLASS: Record<FormResult, string> = {
  V: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  E: 'border-slate-400/25 bg-slate-400/10 text-slate-300',
  D: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
}

/** Ventaja de la mejor cuota sobre la mediana a partir de la cual se avisa. */
const VALUE_THRESHOLD = 5

/** Lectura de la dispersión entre casas (rango mejor-peor sobre la mediana). */
function consensusLabel(dispersion: number): string {
  if (dispersion < 5) return 'consenso alto'
  if (dispersion < 12) return 'consenso medio'
  return 'mercado dividido'
}

function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-[11px] leading-snug text-slate-400">{label}</span>
      <span className="shrink-0 font-mono text-[11px] font-semibold text-white">{value}</span>
    </div>
  )
}

/** Marcador en el orden del partido de la pata ("Local vs Visitante"). */
function scoreInEventOrder(leg: ParleyLeg, state: LegMatchState): string | null {
  if (state.homeScore === null || state.awayScore === null) return null
  const sides = parseEvent(leg.event)
  const aligned = sides
    ? alignScore(sides, {
        home: state.home,
        away: state.away,
        homeScore: state.homeScore,
        awayScore: state.awayScore,
      })
    : null
  return aligned ? `${aligned.home}-${aligned.away}` : `${state.homeScore}-${state.awayScore}`
}

type LegResult = 'ganada' | 'perdida' | 'nula' | 'en_juego' | 'pendiente'

const MANUAL_RESULT: Record<LegManualStatus, LegResult> = { ganada: 'ganada', perdida: 'perdida', nula: 'nula' }

/** Resultado de la pata: la marca manual manda; si no, el marcador confirmado. */
function legResult(leg: ParleyLeg, state: LegMatchState | null): { result: LegResult; reason: string; manual: boolean } {
  if (leg.estadoManual) {
    return { result: MANUAL_RESULT[leg.estadoManual], reason: 'Marcada a mano (ningún feed lo confirmó)', manual: true }
  }
  return { ...autoLegResult(leg, state), manual: false }
}

/** Resultado de la pata según el estado del partido y su mercado. */
function autoLegResult(leg: ParleyLeg, state: LegMatchState | null): { result: LegResult; reason: string } {
  if (!leg.inicio) return { result: 'pendiente', reason: 'Datos de respaldo: sin partido real que evaluar' }
  if (!state || state.status === 'upcoming') return { result: 'pendiente', reason: 'El partido no ha empezado' }
  if (state.status === 'live') return { result: 'en_juego', reason: 'Partido en juego' }
  if (state.status === 'postponed') return { result: 'pendiente', reason: 'Partido aplazado' }
  if (state.status !== 'finished' || state.homeScore === null || state.awayScore === null) {
    return { result: 'pendiente', reason: 'Ningún feed confirma el resultado final' }
  }
  const outcome = evaluateLeg(leg, {
    home: state.home,
    away: state.away,
    homeScore: state.homeScore,
    awayScore: state.awayScore,
    source: state.source,
  })
  if (outcome.status === 'won') return { result: 'ganada', reason: `Resultado final (${state.source})` }
  if (outcome.status === 'lost') return { result: 'perdida', reason: `Resultado final (${state.source})` }
  if (outcome.status === 'push') return { result: 'nula', reason: `${outcome.reason} · ${state.source}` }
  return { result: 'pendiente', reason: outcome.reason }
}

const RESULT_BADGE: Record<LegResult, { label: string; className: string }> = {
  ganada: { label: '✓ Ganada', className: 'border-emerald-400/40 bg-emerald-400/15 text-emerald-200' },
  perdida: { label: '✗ Perdida', className: 'border-rose-400/45 bg-rose-500/15 text-rose-200' },
  nula: { label: '↺ Nula', className: 'border-sky-400/40 bg-sky-400/10 text-sky-200' },
  en_juego: { label: '● En juego', className: 'border-amber-400/40 bg-amber-400/10 text-amber-200' },
  pendiente: { label: 'Pendiente', className: 'border-line/80 bg-white/[0.04] text-slate-300' },
}

/** Línea con el estado del partido: Próximo / En vivo / Finalizado + marcador. */
function MatchStatusLine({ leg, state }: { leg: ParleyLeg; state: LegMatchState | null }) {
  if (!leg.inicio) return null
  const score = state ? scoreInEventOrder(leg, state) : null
  const base = 'inline-flex items-center gap-1 text-[10.5px] whitespace-nowrap'

  if (!state || state.status === 'upcoming') {
    return <span className={`${base} text-slate-400`}>Próximo</span>
  }
  if (state.status === 'live') {
    return (
      <span className={`${base} font-semibold text-rose-200`} title={`Fuente: ${state.source}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
        En vivo{state.detail ? ` · ${state.detail}` : ''}
        {score ? <span className="font-mono">· {score}</span> : null}
      </span>
    )
  }
  if (state.status === 'finished') {
    return (
      <span className={`${base} font-semibold text-slate-200`} title={`Fuente: ${state.source}`}>
        Finalizado{score ? <span className="font-mono">· {score}</span> : null}
        <span className="font-normal text-slate-500">· {state.source}</span>
      </span>
    )
  }
  if (state.status === 'postponed') {
    return <span className={`${base} text-amber-200`}>Aplazado</span>
  }
  return (
    <span className={`${base} text-slate-400`} title="Ningún feed confirma el estado de este partido">
      Sin confirmar
    </span>
  )
}

/** Hora actual que se refresca cada minuto (solo si hace falta). */
function useMinuteClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

/** Horas tras el inicio en que un partido "en juego" sin final ya se da por atascado en el feed. */
const STUCK_LIVE_MS = 3.5 * 60 * 60 * 1000

const MANUAL_OPTIONS: { status: LegManualStatus | null; label: string; className: string }[] = [
  { status: 'ganada', label: 'Ganada', className: 'border-emerald-400/35 text-emerald-200 hover:bg-emerald-400/10' },
  { status: 'perdida', label: 'Perdida', className: 'border-rose-400/40 text-rose-200 hover:bg-rose-500/10' },
  { status: 'nula', label: 'Nula', className: 'border-sky-400/35 text-sky-200 hover:bg-sky-400/10' },
  { status: null, label: 'Pendiente', className: 'border-line/80 text-slate-300 hover:bg-white/[0.05]' },
]

/**
 * Respaldo manual en el ticket: cuando el partido ya empezó y ningún feed
 * confirma el resultado (429, demora del feed o mercado sin estadísticas),
 * el usuario marca la pata con confirmación y el parley se recalcula en COP.
 */
function ManualStatusControl({
  leg,
  autoResult,
  onChange,
}: {
  leg: ParleyLeg
  autoResult: LegResult
  onChange: (status: LegManualStatus | null) => void
}) {
  const [choice, setChoice] = useState<{ status: LegManualStatus | null } | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const current = leg.estadoManual ?? null
  const label = (status: LegManualStatus | null) => MANUAL_OPTIONS.find((option) => option.status === status)?.label ?? 'Pendiente'

  if (choice) {
    return (
      <div
        role="group"
        aria-label="Confirmar estado manual de la pata"
        className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-md border border-acid/30 bg-acid/[0.06] px-2 py-1.5 text-[10.5px]"
      >
        <span className="min-w-0 text-slate-200">
          ¿Marcar como <strong className="text-white">{label(choice.status)}</strong>? Se recalcula el parley (retorno y ganancia en COP).
        </span>
        <button
          type="button"
          onClick={() => {
            onChange(choice.status)
            setSaved(choice.status ? `Marcada como ${label(choice.status)}` : 'Vuelve a Pendiente (automático)')
            setChoice(null)
          }}
          className="rounded border border-acid/50 bg-acid/15 px-2 py-0.5 font-semibold text-acid transition hover:bg-acid/25 focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
        >
          Confirmar
        </button>
        <button
          type="button"
          onClick={() => setChoice(null)}
          className="rounded border border-line/80 px-2 py-0.5 font-semibold text-slate-300 transition hover:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
        >
          Cancelar
        </button>
      </div>
    )
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10.5px]">
      <span className="text-slate-400">
        {current ? 'Marcada a mano · cambiar:' : autoResult === 'en_juego' ? 'El feed no da el final · marcar:' : 'Sin confirmar · marcar:'}
      </span>
      {MANUAL_OPTIONS.filter((option) => option.status !== current && (option.status !== null || current !== null)).map((option) => (
        <button
          key={option.label}
          type="button"
          onClick={() => {
            setSaved(null)
            setChoice({ status: option.status })
          }}
          className={`rounded border px-1.5 py-0.5 font-semibold transition focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${option.className}`}
          aria-label={`Marcar la pata ${leg.selection} como ${option.label}`}
        >
          {option.label}
        </button>
      ))}
      <span aria-live="polite" className="text-emerald-300">
        {saved ? `✓ ${saved}` : ''}
      </span>
    </div>
  )
}

export function ParleyLegItem({ leg, index, matchState = null, onOddsChange, onManualStatus }: ParleyLegItemProps) {
  const research = leg.investigacion
  const consensus = leg.consenso ?? null
  const { result, reason, manual } = legResult(leg, matchState)
  const resultBadge = RESULT_BADGE[result]
  const autoResult = manual ? autoLegResult(leg, matchState).result : result
  const now = useMinuteClock(Boolean(onManualStatus))
  const kickoff = leg.inicio ? Date.parse(leg.inicio) : Number.NaN
  const started = kickoff <= now
  const stuckLive = autoResult === 'en_juego' && kickoff + STUCK_LIVE_MS <= now
  // El feed ya decidió la pata: no hace falta marcarla (salvo que ya tenga marca).
  const showManual =
    Boolean(onManualStatus) && started && (manual || autoResult === 'pendiente' || autoResult === 'nula' || stuckLive)

  return (
    <li className="p-3 transition-colors hover:bg-white/[0.025]">
      <div className="flex gap-2.5">
        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border border-line/80 bg-white/[0.04] font-mono text-[11px] text-slate-400">
          {index + 1}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p
              className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-slate-100"
              title={leg.event}
            >
              <LegCrest leg={leg} size="sm" />
              <span className="truncate">{leg.event}</span>
            </p>
            {onOddsChange && !leg.esDatoReal && leg.cuotaManual ? (
              <OddsEditor key={leg.odds} leg={leg} onCommit={onOddsChange} />
            ) : (
              <span className="shrink-0 font-mono text-[12px] font-semibold text-white">
                {formatOdds(leg.odds)}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
            <span
              className={`rounded border px-1.5 py-0.5 text-[10.5px] font-bold whitespace-nowrap ${resultBadge.className}`}
              title={reason}
              aria-label={`Resultado de la pata: ${resultBadge.label.replace(/^[✓✗●↺] /, '')}${manual ? ' (marcada a mano)' : ''}`}
            >
              {resultBadge.label}
              {manual ? <span className="ml-1 font-semibold opacity-75">· manual</span> : null}
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-line/80 bg-white/[0.04] px-1.5 py-0.5 font-medium text-slate-300">
              <SportIcon sport={leg.sport} className="h-3.5 w-3.5" />
              {leg.market}
            </span>
            <span className="rounded border border-white/[0.06] bg-white/[0.05] px-1.5 py-0.5 font-mono text-slate-300">
              {leg.line}
            </span>
            <span className="truncate text-slate-400">{leg.competition}</span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${
                leg.esDatoReal
                  ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
                  : leg.cuotaEstimada
                    ? 'border-sky-400/25 bg-sky-400/10 text-sky-300'
                    : leg.cuotaManual
                    ? 'border-amber-400/25 bg-amber-400/10 text-amber-200'
                    : 'border-line/80 bg-white/[0.03] text-slate-400'
              }`}
              title={
                leg.esDatoReal && leg.cuotaEnCache
                  ? 'Cuota real de la API guardada en caché: puede haber cambiado en la casa de apuestas'
                  : `Origen de la cuota: ${leg.esDatoReal && leg.proveedor ? leg.proveedor : leg.fuenteDato}`
              }
            >
              {leg.esDatoReal
                ? leg.cuotaEnCache
                  ? 'Cuota en caché'
                  : 'Cuota real'
                : leg.cuotaEstimada
                  ? 'Cuota estimada · editable'
                  : leg.cuotaManual
                    ? 'Cuota manual'
                    : 'Respaldo'}
            </span>
          </div>

          {/* Fecha y hora del partido (hora de Colombia), siempre visibles. */}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {leg.inicio ? (
              <>
                <time
                  dateTime={leg.inicio}
                  className="inline-flex items-center gap-1 text-[10.5px] font-semibold whitespace-nowrap text-slate-200"
                  title="Fecha y hora del partido (hora de Colombia)"
                >
                  <CalendarIcon className="h-3 w-3 text-slate-400" />
                  {formatRelativeKickoff(leg.inicio)} COT
                </time>
                <MatchStatusLine leg={leg} state={matchState} />
              </>
            ) : (
              <span
                className="inline-flex items-center gap-1 text-[10.5px] whitespace-nowrap text-slate-500"
                title="Pata guardada por una versión anterior: se busca su hora real en el calendario"
              >
                <CalendarIcon className="h-3 w-3" />
                Hora por confirmar
              </span>
            )}
          </div>

          <p className="mt-1 text-[11.5px] leading-snug text-slate-300">{leg.selection}</p>

          {showManual && onManualStatus ? (
            <ManualStatusControl leg={leg} autoResult={autoResult} onChange={onManualStatus} />
          ) : null}

          {research?.real ? <ResearchLine research={research} className="mt-1.5" /> : null}

          {leg.note ? (
            <p className="mt-1.5 hidden border-l border-line pl-2 text-[11.5px] leading-snug text-slate-400 italic sm:block">
              {leg.note}
            </p>
          ) : null}

          <details className="group/research mt-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-[11px] font-semibold text-slate-400 transition hover:text-acid focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none">
              <ChevronDownIcon className="h-3 w-3 transition-transform group-open/research:rotate-180" />
              Ver ficha de investigación
            </summary>

            <div className="mt-1.5 space-y-2">
              {/* Métricas calculadas: solo a partir de cuotas reales de la API. */}
              {leg.esDatoReal ? (
                <div className="space-y-1.5 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.04] p-2.5">
                  <p className="text-[10.5px] font-semibold tracking-[0.1em] text-emerald-300 uppercase">
                    Calculado de cuotas reales
                  </p>
                  <MetricRow
                    label="Probabilidad implícita (1 / cuota)"
                    value={formatProbability(impliedProbability(leg.odds))}
                  />
                  {consensus ? (
                    <>
                      {consensus.probabilidadSinMargen !== null ? (
                        <MetricRow
                          label={`Sin margen de las casas (${consensus.margenMercado?.toFixed(1)}%)`}
                          value={formatProbability(consensus.probabilidadSinMargen)}
                        />
                      ) : null}
                      <MetricRow label="Casas analizadas" value={String(consensus.casas)} />
                      <MetricRow
                        label="Mejor cuota vs mediana"
                        value={`${formatOdds(consensus.mejorCuota)} / ${formatOdds(consensus.cuotaMediana)}`}
                      />
                      <MetricRow
                        label={`Dispersión entre casas · ${consensusLabel(consensus.dispersion)}`}
                        value={`${consensus.dispersion.toFixed(1)}%`}
                      />
                      {consensus.ventajaMejorCuota >= VALUE_THRESHOLD ? (
                        <p className="text-[10.5px] leading-snug text-emerald-200">
                          La mejor casa paga {consensus.ventajaMejorCuota.toFixed(1)}% más
                          que la mediana: compara casas antes de apostar.
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <p className="text-[10.5px] text-slate-500">
                      Sin detalle por casa para esta selección.
                    </p>
                  )}
                  <p className="border-t border-emerald-400/15 pt-1.5 text-[10.5px] text-slate-500">
                    Fuente: {leg.fuenteDato} · cuota usada = mediana entre casas
                  </p>
                </div>
              ) : null}

              {/* Investigación previa con datos reales (ESPN / API-Sports). */}
              {research?.real ? (
                <ResearchPanel research={research} />
              ) : /* Análisis estadístico de demostración: solo en los datos de respaldo. */ research ? (
                <div className="space-y-2 rounded-lg border border-line/70 bg-white/[0.025] p-2.5">
                  <p className="text-[10.5px] font-semibold tracking-[0.1em] text-slate-400 uppercase">
                    Análisis estadístico de respaldo
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
                      Racha reciente
                    </span>
                    <span className="flex items-center gap-1" aria-label={`Racha: ${research.racha.join(' ')}`}>
                      {research.racha.map((result, position) => (
                        <span
                          key={`${result}-${position}`}
                          className={`grid h-4.5 w-4.5 place-items-center rounded border font-mono text-[10.5px] font-semibold ${FORM_CLASS[result]}`}
                        >
                          {result}
                        </span>
                      ))}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-2 border-t border-line/60 pt-2">
                    <span className="text-[11px] leading-snug text-slate-400">
                      {research.promedioClave.etiqueta}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-white">
                      {research.promedioClave.valor}
                    </span>
                  </div>

                  <p className="text-[11px] leading-snug text-slate-400">
                    <span className="font-semibold text-slate-300">Contexto:</span>{' '}
                    {research.contexto}
                  </p>
                  <p className="border-l border-acid/40 pl-2 text-[11px] leading-snug text-slate-300">
                    {research.conclusion}
                  </p>
                  {!leg.esDatoReal ? (
                    <MetricRow
                      label="Probabilidad implícita (cuota de respaldo)"
                      value={formatProbability(impliedProbability(leg.odds))}
                    />
                  ) : null}
                  <p className="border-t border-line/60 pt-1.5 text-[10.5px] text-slate-500">
                    Fuente: {leg.esDatoReal ? 'API deportiva' : 'Simulado / Respaldo'} · datos de demostración
                  </p>
                </div>
              ) : leg.cuotaEstimada ? (
                <p className="rounded-lg border border-sky-400/20 bg-sky-400/[0.04] px-2.5 py-2 text-[10.5px] leading-snug text-slate-400">
                  Partido real. La cuota{' '}
                  <span className="font-mono text-slate-200">{formatOdds(leg.odds)}</span> es una
                  referencia estimada (la API no entregó cuota para esta pata) que pudiste editar:
                  no viene de una casa de apuestas ni de estadísticas.
                </p>
              ) : leg.cuotaManual ? (
                <p className="rounded-lg border border-amber-400/20 bg-amber-400/[0.04] px-2.5 py-2 text-[10.5px] leading-snug text-slate-400">
                  Partido real del Centro de Partidos. La cuota{' '}
                  <span className="font-mono text-slate-200">{formatOdds(leg.odds)}</span> la
                  escribiste tú: no viene de una casa de apuestas ni hay estadísticas.
                </p>
              ) : (
                <p className="rounded-lg border border-line/60 px-2.5 py-2 text-[10.5px] leading-snug text-slate-500">
                  Sin estadísticas de partido: la API solo entrega cuotas, así que
                  no se muestran rachas ni promedios.
                </p>
              )}
            </div>
          </details>
        </div>
      </div>
    </li>
  )
}
