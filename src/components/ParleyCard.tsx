import { useState } from 'react'
import type { Parley, ParleyResultStatus, Sport } from '../types'
import {
  formatCurrency,
  formatOdds,
  formatProbability,
  formatSignedCurrency,
} from '../utils/format'
import {
  SPORTS_META,
  RISK_META,
  getParleySports,
  parleyRiskAssignment,
  riskFitNote,
} from '../utils/parley'
import {
  calculateParley,
  calculatePayout,
  combinedImpliedProbability,
} from '../utils/parleyCalculator'
import { ConfidenceMeter } from './ConfidenceMeter'
import type { LegMatchState } from '../services/matchCenterService'
import { legMatchKey } from '../utils/parleySettlement'
import { ParleyLegItem } from './ParleyLegItem'
import { ResultControl } from './ResultControl'
import { RiskBadge } from './RiskBadge'
import { CalendarIcon, CheckIcon, SearchIcon, SparklesIcon, SportIcon } from './icons'
import { firstKickoff, formatParleyDay, parleyDate } from '../utils/parleyDay'
import { bogotaMidnight, formatRelativeKickoff } from '../utils/week'

interface ParleyCardProps {
  parley: Parley
  stake: number
  resultStatus: ParleyResultStatus
  /** Presente si el estado se detectó automáticamente con resultados finalizados. */
  autoNote?: string
  legStates: ReadonlyMap<string, LegMatchState>
  onResultChange: (status: ParleyResultStatus) => void
  /** Día actual en Colombia (YYYY-MM-DD) para rotular la jornada. */
  todayKey: string
  /** Elimina el parley (y su resultado) de la cuenta. */
  onDelete?: () => void
}

/** Botón "Eliminar" con confirmación en línea (sin diálogos del navegador). */
function DeleteParley({ title, onDelete }: { title: string; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false)
  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={`Eliminar ${title}`}
        className="text-[11px] font-semibold text-slate-500 transition-colors hover:text-rose-300 focus-visible:ring-2 focus-visible:ring-rose-400/40 focus-visible:outline-none"
      >
        Eliminar
      </button>
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-[11px]" role="group" aria-label="Confirmar eliminación">
      <span className="text-slate-400">¿Eliminar este parley y su resultado?</span>
      <button
        type="button"
        onClick={onDelete}
        className="rounded-md border border-rose-400/40 px-2 py-0.5 font-semibold text-rose-200 hover:bg-rose-500/15"
      >
        Sí, eliminar
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        className="rounded-md border border-line px-2 py-0.5 font-semibold text-slate-300 hover:bg-white/[0.05]"
      >
        Cancelar
      </button>
    </div>
  )
}

function SportChip({ sport }: { sport: Sport }) {
  const meta = SPORTS_META[sport]

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${meta.chipClass}`}
    >
      <SportIcon sport={sport} className="h-3.5 w-3.5" />
      {meta.label}
    </span>
  )
}

export function ParleyCard({
  parley,
  stake,
  resultStatus,
  autoNote,
  legStates,
  onResultChange,
  onDelete,
  todayKey,
}: ParleyCardProps) {
  const { totalOdds } = calculateParley(parley.legs)
  // Nivel según la cuota total actual; entre tramos, el más cercano.
  const assignment = parleyRiskAssignment(parley)
  const risk = assignment.level
  const fitNote = riskFitNote(totalOdds, assignment)
  const payout = calculatePayout(stake, totalOdds)
  const sports = getParleySports(parley)
  const liveLegs = parley.legs.filter((leg) => leg.esDatoReal).length
  const manualLegs = parley.legs.filter((leg) => !leg.esDatoReal && leg.cuotaManual).length
  const fallbackLegs = parley.legs.length - liveLegs - manualLegs
  const probability = combinedImpliedProbability(parley.legs)
  const source =
    liveLegs === parley.legs.length
      ? {
          label: 'Cuotas reales',
          title: 'Todas las cuotas vienen de la API deportiva',
          className: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
        }
      : manualLegs === parley.legs.length
        ? {
            label: 'Cuota manual',
            title: 'Partidos reales de la agenda con cuotas escritas por ti',
            className: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
          }
        : liveLegs === 0 && manualLegs === 0
        ? {
            label: 'Respaldo',
            title: 'Datos simulados de respaldo, no son cuotas en vivo',
            className: 'border-line bg-white/[0.04] text-slate-400',
          }
        : {
            label: `Mixto · ${liveLegs}/${parley.legs.length} cuota real`,
            title: 'Combina cuotas reales de la API, de respaldo o escritas por ti',
            className: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
          }


  return (
    <article
      aria-label={`${parley.title}, cuota total ${formatOdds(totalOdds)}, montos en pesos colombianos`}
      className="group flex h-full flex-col overflow-hidden rounded-xl border border-line bg-panel transition-colors duration-200 hover:border-white/15"
    >
      <div
        className={`h-0.5 w-full ${RISK_META[risk].barClass} opacity-60`}
        aria-hidden="true"
      />

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {sports.map((sport) => (
              <SportChip key={sport} sport={sport} />
            ))}
            {parley.generated ? (
              <span className="inline-flex items-center rounded-md border border-violet-400/30 bg-violet-400/10 px-1.5 py-0.5 text-[11px] font-semibold text-violet-300">
                Generado
              </span>
            ) : parley.custom ? (
              <span className="inline-flex items-center rounded-md border border-acid/30 bg-acid/10 px-1.5 py-0.5 text-[11px] font-semibold text-acid">
                Simulador
              </span>
            ) : null}
            <span
              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${source.className}`}
              title={source.title}
            >
              {source.label}
            </span>
          </div>
          <RiskBadge level={risk} fit={assignment.fit} />
        </div>

        <h3 className="mt-3 text-[16px] leading-snug font-semibold text-white">
          {parley.title}
        </h3>
        <ParleyDayLine parley={parley} todayKey={todayKey} />
        {fitNote ? (
          <p className="mt-1 text-[11px] leading-snug break-words text-slate-400">{fitNote}</p>
        ) : null}

        <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] items-end gap-4 border-y border-line/70 py-4">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
              Cuota total
            </p>
            <p className="mt-1 text-[30px] leading-none font-semibold tracking-tight text-white tabular-nums">
              {totalOdds.toFixed(2)}
              <span className="text-acid">x</span>
            </p>
          </div>
          <ConfidenceMeter confidence={parley.confidence} />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-line/70 bg-white/[0.025] px-2.5 py-2">
            <p className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
              Origen de las patas
            </p>
            <p className="mt-0.5 font-mono text-[11.5px] font-semibold">
              <span className="text-emerald-300">{liveLegs} cuota real</span>
              <span className="text-slate-500"> · </span>
              <span className="text-slate-300">{fallbackLegs} respaldo</span>
              {manualLegs > 0 ? (
                <>
                  <span className="text-slate-500"> · </span>
                  <span className="text-amber-200">{manualLegs} manual</span>
                </>
              ) : null}
            </p>
          </div>
          <div
            className="rounded-lg border border-line/70 bg-white/[0.025] px-2.5 py-2"
            title="Producto de 1 / cuota de cada pata (= 1 / cuota total)"
          >
            <p className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
              Prob. implícita combinada
            </p>
            <p className="mt-0.5 font-mono text-[11.5px] font-semibold text-white">
              {formatProbability(probability)}
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 overflow-hidden rounded-xl border border-line/80 bg-base/40">
          <div className="px-2.5 py-2.5">
            <p className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
              Inversión
            </p>
            <p className="mt-0.5 font-mono text-[12px] font-semibold text-slate-300">
              {formatCurrency(payout.stake)}
            </p>
          </div>
          <div className="border-x border-line/70 px-2.5 py-2.5">
            <p className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
              Retorno
            </p>
            <p className="mt-0.5 font-mono text-[12px] font-semibold text-white">
              {formatCurrency(payout.payout)}
            </p>
          </div>
          <div className="px-2.5 py-2.5">
            <p className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
              Ganancia
            </p>
            <p className="mt-0.5 font-mono text-[12px] font-semibold text-acid">
              {formatSignedCurrency(payout.profit)}
            </p>
          </div>
        </div>
        <p className="mt-1 text-right text-[10.5px] text-slate-400">
          Montos en pesos colombianos (COP), sin decimales
        </p>

        <div className="mt-3">
          <ResultControl
            status={resultStatus}
            onChange={onResultChange}
            title={parley.title}
          />
          {autoNote && resultStatus !== 'pendiente' ? (
            <p
              className={`mt-1.5 rounded-md border px-2 py-1.5 text-[10.5px] leading-snug ${
                resultStatus === 'ganado'
                  ? 'border-emerald-400/20 bg-emerald-400/[0.05] text-emerald-200/90'
                  : 'border-rose-400/20 bg-rose-400/[0.05] text-rose-200/90'
              }`}
              role="status"
            >
              <span className="font-semibold">Detectado automáticamente</span> por
              resultados finalizados · {autoNote}. Puedes corregirlo con los botones.
            </p>
          ) : null}
          {onDelete ? (
            <div className="mt-2 flex justify-end">
              <DeleteParley title={parley.title} onDelete={onDelete} />
            </div>
          ) : null}
        </div>

        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            <SparklesIcon className="h-3.5 w-3.5 text-acid/80" />
            Análisis
          </p>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-400">
            {parley.analysis}
          </p>
        </div>

        <div className="mt-4 rounded-xl border border-line/60 bg-white/[0.025] p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
            <SearchIcon className="h-3.5 w-3.5 text-acid/80" />
            Investigación
            <span className="ml-auto font-mono text-[10.5px] font-medium tracking-normal text-slate-400 normal-case">
              {parley.research.length} hallazgos
            </span>
          </p>
          <ul className="mt-2 space-y-1.5">
            {parley.research.map((finding, index) => (
              <li
                key={`${index}-${finding}`}
                className="flex gap-2 text-[11.5px] leading-snug text-slate-400"
              >
                <CheckIcon className="mt-0.5 h-3 w-3 shrink-0 text-acid/60" />
                <span>{finding}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
              Selecciones
            </p>
            <p className="font-mono text-[11px] text-slate-400">
              {parley.legs.length} patas · {formatOdds(totalOdds)}
            </p>
          </div>
          <ul className="mt-2 divide-y divide-line/60 overflow-hidden rounded-xl border border-line/70 bg-base/30">
            {parley.legs.map((leg, index) => (
              <ParleyLegItem
                key={leg.id}
                leg={leg}
                index={index}
                matchState={legStates.get(legMatchKey(leg) ?? '') ?? null}
              />
            ))}
          </ul>
        </div>
      </div>
    </article>
  )
}

/** Día y hora de la jornada del parley (hora de Colombia): "Hoy · 15:00". */
function ParleyDayLine({ parley, todayKey }: { parley: Parley; todayKey: string }) {
  const kickoff = firstKickoff(parley)
  const day = parleyDate(parley)
  // Mediodía de hoy en Colombia: solo importa el día para "Hoy"/"Mañana"/"Ayer".
  const label = kickoff
    ? formatRelativeKickoff(kickoff, bogotaMidnight(todayKey) + 12 * 3_600_000)
    : day
      ? formatParleyDay(day, todayKey)
      : null

  return (
    <p className="mt-1 flex items-center gap-1.5 text-[11.5px] font-medium text-slate-400">
      <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-slate-500" />
      <span className="text-slate-500">Jornada:</span>
      <span className="text-slate-200">{label ?? 'Fecha por confirmar'}</span>
    </p>
  )
}
