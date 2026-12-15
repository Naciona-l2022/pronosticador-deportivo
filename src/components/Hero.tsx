import type { RiskFilter, RiskLevel } from '../types'
import {
  RISK_META,
  RISK_ORDER,
  SUPPORTED_MARKETS,
  MARKET_LABELS,
} from '../utils/parley'
import { SparklesIcon } from './icons'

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
    <section className="pt-8 sm:pt-11">
      <div className="grid gap-7 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center lg:gap-10">
        <div className="max-w-2xl">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-acid/30 bg-acid/10 px-2.5 py-1 text-[10px] font-bold tracking-[0.14em] text-acid uppercase">
              <SparklesIcon className="h-3 w-3" />
              {totalParleys} parleys analizados
            </span>
            <span className="text-[11px] text-muted">{sourceLabel}</span>
          </div>

          <h1 className="mt-4 font-display text-3xl leading-[1.05] font-bold tracking-tight text-white sm:text-4xl lg:text-[42px]">
            Parleys con criterio,
            <br className="hidden sm:block" /> riesgo a la vista.
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-400 sm:text-[15px]">
            Fútbol, baloncesto y tenis en un solo tablero. Revisa la cuota total, la
            confianza del análisis y la investigación detrás de cada selección. Ajusta
            tu monto en pesos colombianos y compara el retorno potencial antes de decidir.
          </p>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-muted uppercase">
              Rangos de riesgo
            </p>
            <p className="text-[10px] text-slate-400">Toca para filtrar</p>
          </div>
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
                  className={`group relative overflow-hidden rounded-xl border p-3 text-left transition duration-200 focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
                    active
                      ? `border-transparent bg-gradient-to-br ${meta.surfaceClass} ring-1 to-transparent ${meta.ringClass}`
                      : 'border-line bg-panel/60 hover:-translate-y-0.5 hover:border-white/20 hover:bg-panel'
                  }`}
                >
                  <span
                    className={`absolute inset-x-0 top-0 h-0.5 ${meta.barClass} ${
                      active ? 'opacity-100' : 'opacity-40'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dotClass}`}
                      aria-hidden="true"
                    />
                    <span className="truncate text-[11px] font-semibold text-white">
                      {meta.shortLabel}
                    </span>
                    <span className="ml-auto font-mono text-[10px] text-muted">
                      {counts[level]}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[10px] text-slate-400">{meta.range}</p>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <div className="mt-7 flex flex-wrap items-center gap-1.5 border-y border-line/60 py-3">
        <span className="mr-1 text-[10px] font-semibold tracking-[0.16em] text-muted uppercase">
          Mercados
        </span>
        {SUPPORTED_MARKETS.map((market) => (
          <span
            key={market}
            className="rounded-full border border-line/80 bg-white/[0.03] px-2.5 py-1 text-[10.5px] font-medium whitespace-nowrap text-slate-400"
          >
            {MARKET_LABELS[market]}
          </span>
        ))}
        <span className="ml-auto hidden text-[10.5px] text-slate-400 sm:inline">
          Cuotas y retornos en COP
        </span>
      </div>
    </section>
  )
}
