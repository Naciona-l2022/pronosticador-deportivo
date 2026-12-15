import { RISK_GROUP_META, type RiskGroup } from '../utils/parley'

interface RiskBadgeProps {
  level: RiskGroup
  className?: string
}

export function RiskBadge({ level, className = '' }: RiskBadgeProps) {
  const meta = RISK_GROUP_META[level]

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide uppercase ${meta.badgeClass} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
      {meta.shortLabel}
    </span>
  )
}
