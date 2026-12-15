import type { ReactNode } from 'react'
import type { ParleyFilters, SportFilter } from '../types'
import { formatCurrency, formatInteger } from '../utils/format'
import { RISK_FILTERS, RISK_META, SPORTS_META, SPORT_ORDER } from '../utils/parley'
import { BrandMark, BrandName } from './BrandLogo'
import { LayersIcon, SearchIcon, SportIcon, XIcon } from './icons'

interface HeaderProps {
  filters: ParleyFilters
  onFiltersChange: (patch: Partial<ParleyFilters>) => void
  stakeInput: string
  onStakeChange: (value: string) => void
  resultCount: number
  totalCount: number
  /** Botones de cuenta (sesión y administración). */
  actions?: ReactNode
}

const SPORT_OPTIONS: { id: SportFilter; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  ...SPORT_ORDER.map((sport) => ({ id: sport, label: SPORTS_META[sport].label })),
]

const STAKE_PRESETS = [10000, 20000, 50000]

function pillClass(active: boolean, activeClass = 'border-acid/45 bg-acid/[0.12] text-white pill-glow'): string {
  return [
    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-all duration-200 outline-none sm:px-3 sm:py-1.5 sm:text-[12.5px]',
    'focus-visible:ring-2 focus-visible:ring-acid/40',
    active
      ? activeClass
      : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/15 hover:bg-white/[0.05] hover:text-slate-200',
  ].join(' ')
}

export function Header({
  filters,
  onFiltersChange,
  stakeInput,
  onStakeChange,
  resultCount,
  totalCount,
  actions,
}: HeaderProps) {
  const activeStake = Number.parseFloat(stakeInput)

  return (
    <header className="glass relative z-40 border-b border-white/[0.08] shadow-[0_10px_30px_-18px_rgb(0_0_0_/_0.9)] lg:sticky lg:top-0">
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold/30 to-transparent"
        aria-hidden="true"
      />
      <div className="mx-auto w-full max-w-[1400px] min-w-0 px-3 sm:px-6">
        {/* Fila superior: marca + monto base */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-x-3 gap-y-3 py-3 sm:gap-x-6 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <BrandMark />
            <div className="min-w-0">
              <p>
                <BrandName />
              </p>
              <p className="mt-1.5 hidden text-[10.5px] font-medium tracking-[0.06em] text-muted uppercase sm:block">
                Fútbol · Baloncesto · Tenis
              </p>
            </div>
          </div>

          <div className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-start gap-2.5 sm:w-auto sm:justify-end">
            <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[11.5px] font-medium text-slate-300 tabular-nums md:inline-flex">
              {resultCount === totalCount
                ? `${totalCount} parleys`
                : `${resultCount} de ${totalCount}`}
            </span>

            <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-white/10 bg-white/[0.03] py-1.5 pr-1.5 pl-2.5 shadow-[inset_0_1px_0_rgb(255_255_255_/_0.05)] sm:w-auto sm:flex-nowrap sm:py-1 sm:pr-1 sm:pl-3">
              <label
                htmlFor="stake-input"
                className="shrink-0 text-[10.5px] font-semibold tracking-[0.12em] whitespace-nowrap text-gold/80 uppercase sm:text-[11px]"
              >
                Monto COP
              </label>
              <div className="flex h-8 min-w-0 shrink-0 items-center rounded-lg bg-black/40 px-2 ring-1 ring-white/10 transition focus-within:ring-acid/60 focus-within:shadow-[0_0_16px_-4px_rgb(94_168_255_/_0.6)]">
                <span className="font-mono text-sm text-slate-500">$</span>
                <input
                  id="stake-input"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1000"
                  value={stakeInput}
                  onChange={(event) => onStakeChange(event.target.value)}
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label="Monto base de la apuesta en pesos colombianos"
                  title="Monto base en pesos colombianos (COP)"
                  className="w-[4.75rem] bg-transparent text-right font-mono text-sm font-bold text-white tabular-nums outline-none sm:w-20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              </div>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
                {STAKE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onStakeChange(String(preset))}
                    aria-pressed={activeStake === preset}
                    aria-label={`Monto base ${formatCurrency(preset)} COP`}
                    title={formatCurrency(preset)}
                    className={`h-6 shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap tabular-nums transition-all sm:h-7 sm:px-2.5 sm:py-1 sm:text-xs ${
                      activeStake === preset
                        ? 'border-acid/45 bg-acid/[0.12] text-white pill-glow'
                        : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    $ {formatInteger(preset / 1000)} mil
                  </button>
                ))}
              </div>
            </div>

            {actions}
          </div>
        </div>

        {/* Fila de filtros + buscador */}
        <div className="flex min-w-0 flex-col gap-2.5 border-t border-white/[0.06] py-3 xl:flex-row xl:items-center xl:gap-5">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
            <div
              className="flex min-w-0 flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filtrar por deporte"
            >
              {SPORT_OPTIONS.map((option) => {
                const active = filters.sport === option.id
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onFiltersChange({ sport: option.id })}
                    aria-pressed={active}
                    className={pillClass(active)}
                  >
                    {option.id === 'todos' ? (
                      <LayersIcon
                        className={`h-4 w-4 shrink-0 ${active ? 'text-acid' : 'text-slate-400'}`}
                      />
                    ) : (
                      <SportIcon
                        sport={option.id}
                        className={`h-4 w-4 transition-opacity ${active ? 'opacity-100' : 'opacity-75'}`}
                      />
                    )}
                    {option.label}
                  </button>
                )
              })}
            </div>

            <span className="hidden h-5 w-px shrink-0 bg-white/10 sm:block" aria-hidden="true" />

            <div
              className="flex min-w-0 flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filtrar por nivel de riesgo"
            >
              <span className="mr-0.5 shrink-0 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase sm:hidden">
                Riesgo
              </span>
              {RISK_FILTERS.map((option) => {
                const active = filters.risk === option.id
                const meta = option.id === 'todos' ? null : RISK_META[option.id]

                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onFiltersChange({ risk: option.id })}
                    aria-pressed={active}
                    className={pillClass(active, meta?.activePillClass)}
                  >
                    {meta ? (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
                        aria-hidden="true"
                      />
                    ) : null}
                    {option.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="relative w-full xl:w-72 xl:shrink-0">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={filters.query}
              onChange={(event) => onFiltersChange({ query: event.target.value })}
              placeholder="Equipo, jugador o torneo…"
              aria-label="Buscar por equipo, jugador o torneo"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              className="h-9 w-full rounded-full border border-white/10 bg-white/[0.03] pr-9 pl-9 text-[13px] text-white outline-none transition placeholder:text-slate-500 focus:border-white/25 focus:ring-2 focus:ring-acid/15 [&::-webkit-search-cancel-button]:hidden"
            />
            {filters.query ? (
              <button
                type="button"
                onClick={() => onFiltersChange({ query: '' })}
                aria-label="Limpiar búsqueda"
                className="absolute top-1/2 right-2.5 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  )
}
