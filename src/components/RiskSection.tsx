import type { LegMatchState } from '../services/matchCenterService'
import type { LegManualStatus, Parley, ParleyResultStatus, RiskLevel } from '../types'
import { RISK_META } from '../utils/parley'
import { ParleyCard } from './ParleyCard'

interface RiskSectionProps {
  level: RiskLevel
  parleys: Parley[]
  stake: number
  /** Monto registrado de los parleys ya cerrados (id → COP). */
  recordedStakes?: Record<string, number>
  /** Retorno registrado de los parleys ganados (id → COP). */
  recordedPayouts?: Record<string, number>
  results: Record<string, ParleyResultStatus>
  /** Detalle de los parleys liquidados automáticamente con resultados finales. */
  autoNotes: Record<string, string>
  /** Estado de los partidos de las patas (legMatchKey → estado). */
  legStates: ReadonlyMap<string, LegMatchState>
  onResultChange: (parley: Parley, status: ParleyResultStatus) => void
  onDelete?: (parley: Parley) => void
  /** Ajusta la cuota de una pata estimada o manual de un parley. */
  onLegOddsChange?: (parley: Parley, legId: string, odds: number) => void
  /** Marca a mano el estado de una pata sin resultado confirmado. */
  onLegManualStatus?: (parley: Parley, legId: string, status: LegManualStatus | null) => void
  /** Distingue los ids de encabezado cuando hay varias listas (una por día). */
  idSuffix?: string
  /** Día actual en Colombia (YYYY-MM-DD). */
  todayKey: string
}

export function RiskSection({
  level,
  parleys,
  stake,
  recordedStakes,
  recordedPayouts,
  results,
  autoNotes,
  legStates,
  onResultChange,
  onDelete,
  onLegOddsChange,
  onLegManualStatus,
  idSuffix,
  todayKey,
}: RiskSectionProps) {
  const meta = RISK_META[level]
  const headingId = idSuffix ? `risk-${level}-${idSuffix}` : `risk-${level}`

  return (
    <section aria-labelledby={headingId} className="mt-9 first:mt-0">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`}
          aria-hidden="true"
        />
        <h2
          id={headingId}
          className="text-[18px] font-semibold tracking-tight text-white"
        >
          {meta.label}
        </h2>
        <span
          className={`rounded-full border px-2.5 py-0.5 font-mono text-[11.5px] tabular-nums font-semibold ${meta.badgeClass}`}
        >
          {meta.range}
        </span>
        <p className="hidden max-w-md truncate text-[11px] text-slate-400 xl:block">
          {meta.description}
        </p>
        <p className="ml-auto font-mono text-[11px] text-slate-400">
          {parleys.length} {parleys.length === 1 ? 'parley' : 'parleys'}
        </p>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {parleys.map((parley) => (
          <ParleyCard
            key={parley.id}
            parley={parley}
            stake={recordedStakes?.[parley.id] ?? stake}
            stakeRecorded={recordedStakes?.[parley.id] !== undefined}
            recordedPayout={recordedPayouts?.[parley.id]}
            resultStatus={results[parley.id] ?? 'pendiente'}
            autoNote={autoNotes[parley.id]}
            legStates={legStates}
            onResultChange={(status) => onResultChange(parley, status)}
            onDelete={onDelete ? () => onDelete(parley) : undefined}
            onLegOddsChange={
              onLegOddsChange ? (legId, odds) => onLegOddsChange(parley, legId, odds) : undefined
            }
            onLegManualStatus={
              onLegManualStatus ? (legId, status) => onLegManualStatus(parley, legId, status) : undefined
            }
            todayKey={todayKey}
          />
        ))}
      </div>
    </section>
  )
}
