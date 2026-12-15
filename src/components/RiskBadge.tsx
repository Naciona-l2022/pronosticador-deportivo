import type { RiskLevel } from '../types'
import type { RiskFit } from '../utils/parleyCalculator'
import { RISK_FIT_SUFFIX, RISK_META } from '../utils/parley'

interface RiskBadgeProps {
  level: RiskLevel
  /** Asignado por cercanía: agrega "−" o "+" a la etiqueta. */
  fit?: RiskFit
  className?: string
}

export function RiskBadge({ level, fit = 'en_rango', className = '' }: RiskBadgeProps) {
  const meta = RISK_META[level]

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide uppercase ${meta.badgeClass} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.shortLabel}
      {RISK_FIT_SUFFIX[fit]}
    </span>
  )
}
