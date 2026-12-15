import type { RiskFilter, RiskLevel } from '../types'
import {
  RISK_META,
  RISK_ORDER,
  SUPPORTED_MARKETS,
  MARKET_LABELS,
} from '../utils/parley'

interface HeroProps {
  counts: Record<RiskLevel, number>
  activeRisk: RiskFilter
  onRiskChange: (risk: RiskFilter) => void
  totalParleys: number
  sourceLabel: string
}

export function Hero({
  counts,
  activeRisk,
  onRiskChange,
  totalParleys,
  sourceLabel,
}: HeroProps) {
  return (
    <section className="pt-8 sm:pt-10">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end lg:gap-10">
        <div className="max-w-2xl">
          <p className="text-[12px] font-medium text-slate-400">
            {totalParleys} parleys analizados
            <span className="mx-2 text-slate-600" aria-hidden="true">
              ·
            </span>
            {sourceLabel}
          </p>
          <h1 className="mt-2 text-[28px] leading-tight font-semibold tracking-tight text-white sm:text-[32px]">
            Parleys con criterio, riesgo a la vista.
          </h1>
          <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-slate-400">
            Fútbol, baloncesto y tenis en un solo tablero: cuota total, confianza del
            análisis y retorno estimado en pesos colombianos.
          </p>
        </div>

        <div role="group" aria-label="Rangos de riesgo">
          <div className="grid grid-cols-3 gap-2">
            {RISK_ORDER.map((level) => {
              const meta = RISK_META[level]
              const active = activeRisk === level

              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => onRiskChange(active ? 'todos' : level)}
                  aria-pressed={active}
                  aria-label={`Filtrar por ${meta.label}, rango ${meta.range}`}
                  className={`rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none ${
                    active
                      ? 'border-white/20 bg-white/[0.06]'
                      : 'border-line bg-panel hover:border-white/15'
                  }`}
                >
                  <span className="flex items-start gap-1.5">
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`}
                      aria-hidden="true"
                    />
                    <span className="text-[12.5px] leading-snug font-medium text-white">
                      {meta.shortLabel}
                    </span>
                  </span>
                  <span className="mt-1 block font-mono text-[11.5px] text-slate-500">
                    {meta.range}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] text-slate-400">
                    {counts[level]} {counts[level] === 1 ? 'parley' : 'parleys'}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-slate-500">
        <span className="font-medium text-slate-400">Mercados:</span>
        {SUPPORTED_MARKETS.map((market, index) => (
          <span key={market} className="whitespace-nowrap">
            {MARKET_LABELS[market]}
            {index < SUPPORTED_MARKETS.length - 1 ? (
              <span className="ml-3 text-slate-700" aria-hidden="true">
                /
              </span>
            ) : null}
          </span>
        ))}
      </div>
    </section>
  )
}
