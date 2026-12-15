import { formatConfidence } from '../utils/format'
import { getConfidenceMeta } from '../utils/parley'

interface ConfidenceMeterProps {
  confidence: number
}

export function ConfidenceMeter({ confidence }: ConfidenceMeterProps) {
  const meta = getConfidenceMeta(confidence)

  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] font-semibold tracking-[0.14em] text-muted uppercase">
          Confianza
        </span>
        <span className={`text-[11px] font-semibold ${meta.textClass}`}>
          {meta.label} · {formatConfidence(confidence)}
        </span>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.08]"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={confidence}
        aria-label="Nivel de confianza del análisis"
      >
        <div
          className={`h-full rounded-full ${meta.barClass} transition-[width] duration-500`}
          style={{ width: `${Math.min(100, Math.max(0, confidence))}%` }}
        />
      </div>
    </div>
  )
}
