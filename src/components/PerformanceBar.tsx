import type { ParleyResultRecord } from '../types'
import { formatCurrency, formatSignedCurrency } from '../utils/format'
import { ChartIcon } from './icons'

interface PerformanceBarProps {
  results: Record<string, ParleyResultRecord>
}

export function PerformanceBar({ results }: PerformanceBarProps) {
  const records = Object.values(results)
  const played = records.length
  const won = records.filter((record) => record.status === 'ganado').length
  const lost = played - won
  const staked = records.reduce((total, record) => total + record.stake, 0)
  const balance = records.reduce((total, record) => total + record.profit, 0)
  const hitRate = played > 0 ? Math.round((won / played) * 100) : 0

  const stats = [
    {
      label: 'Resueltos',
      value: String(played),
      detail: played > 0 ? `${won}G · ${lost}P` : 'Sin registrar',
      valueClass: 'text-white',
    },
    {
      label: 'Efectividad',
      value: `${hitRate}%`,
      detail: played > 0 ? `${won} de ${played}` : '—',
      valueClass: 'text-sky-300',
    },
    {
      label: 'Total apostado',
      value: formatCurrency(staked),
      detail: 'Solo resultados cerrados',
      valueClass: 'text-slate-200',
    },
    {
      label: 'Balance neto',
      value: formatSignedCurrency(balance),
      detail: balance > 0 ? 'Ganancia acumulada' : balance < 0 ? 'Pérdida acumulada' : 'Sin movimientos',
      valueClass: balance > 0 ? 'text-emerald-300' : balance < 0 ? 'text-red-300' : 'text-slate-200',
    },
  ]

  return (
    <section
      aria-label="Rendimiento de los parleys registrados"
      className="mt-7 min-w-0 overflow-hidden rounded-2xl border card-premium"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/[0.06] px-4 py-2.5">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-white">
          <ChartIcon className="h-3.5 w-3.5 text-gold" />
          Rendimiento registrado
        </p>
        <p className="text-[11.5px] text-slate-400">
          {played === 0
            ? 'Marca un parley como Ganado o Perdido para empezar el balance.'
            : 'Calculado con los parleys marcados como Ganado o Perdido.'}
        </p>
        <span className="ml-auto font-mono text-[11px] text-slate-500">COP</span>
      </div>

      <div className="grid grid-cols-2 divide-x divide-y divide-white/[0.06] sm:grid-cols-4 sm:divide-y-0">
        {stats.map((stat) => (
          <div key={stat.label} className="px-4 py-3">
            <p className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
              {stat.label}
            </p>
            <p className={`mt-0.5 font-mono text-[17px] font-bold tracking-tight break-words tabular-nums sm:text-[18px] ${stat.valueClass}`}>
              {stat.value}
            </p>
            <p className="mt-0.5 text-[10.5px] leading-snug break-words text-slate-500">{stat.detail}</p>
          </div>
        ))}
      </div>
    </section>
  )
}
