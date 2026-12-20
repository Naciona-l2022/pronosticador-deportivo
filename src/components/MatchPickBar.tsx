import { CheckIcon, RefreshIcon, SparklesIcon } from './icons'

interface MatchPickBarProps {
  /** Partidos marcados (visibles con el filtro de deporte actual). */
  count: number
  /** Marcados de otro deporte que el filtro deja fuera. */
  hiddenByFilter?: number
  building: boolean
  onClear: () => void
  onBuild: () => void
  className?: string
}

/**
 * Barra de "Armar parley con selección": contador de partidos marcados,
 * limpiar y armar el ticket con una pata automática por partido.
 */
export function MatchPickBar({ count, hiddenByFilter = 0, building, onClear, onBuild, className = '' }: MatchPickBarProps) {
  if (count === 0) {
    return (
      <p className={`text-[10.5px] leading-snug text-slate-500 ${className}`}>
        Marca 2 o más partidos con <span className="font-semibold text-slate-300">☐ Elegir</span> y la app arma el parley
        sola (una pata por partido, cuota real o estimada · editable).
      </p>
    )
  }
  const ready = count >= 2
  return (
    <div
      role="region"
      aria-label="Partidos elegidos para armar un parley"
      className={`flex flex-wrap items-center gap-2 rounded-xl border border-acid/25 bg-acid/[0.06] px-3 py-2 ${className}`}
    >
      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-white" aria-live="polite">
        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-acid px-1 font-mono text-[11px] font-bold text-black">
          {count}
        </span>
        {count === 1 ? 'partido elegido' : 'partidos elegidos'}
      </span>
      {hiddenByFilter > 0 ? (
        <span className="text-[10.5px] text-slate-400">
          ({hiddenByFilter} de otro deporte, fuera del filtro)
        </span>
      ) : null}
      {!ready ? <span className="text-[10.5px] text-slate-400">Elige al menos 2</span> : null}
      <span className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          onClick={onClear}
          className="h-8 rounded-lg border border-line px-2.5 text-[11.5px] font-semibold text-slate-300 transition hover:text-white focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
        >
          Limpiar
        </button>
        <button
          type="button"
          onClick={onBuild}
          disabled={!ready || building}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-acid px-3 text-[11.5px] font-bold text-black transition hover:bg-[#8cc2ff] focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-slate-500"
        >
          {building ? <RefreshIcon className="h-3.5 w-3.5 animate-spin" /> : <SparklesIcon className="h-3.5 w-3.5" />}
          {building ? 'Armando…' : 'Armar parley con selección'}
        </button>
      </span>
    </div>
  )
}

/** Botón de marcado rápido de un partido. */
export function MatchPickToggle({
  picked,
  onToggle,
  label,
  compact = false,
}: {
  picked: boolean
  onToggle: () => void
  label: string
  compact?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={picked}
      aria-label={picked ? `Quitar ${label} de la selección` : `Elegir ${label} para armar el parley`}
      title={picked ? 'Quitar de la selección' : 'Elegir para "Armar parley con selección"'}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border text-[11px] font-semibold transition focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
        compact ? 'h-6 px-1.5' : 'h-7 px-2'
      } ${
        picked
          ? 'border-acid/45 bg-acid/15 text-acid'
          : 'border-line text-slate-400 hover:border-white/25 hover:text-white'
      }`}
    >
      <span
        className={`grid h-3.5 w-3.5 place-items-center rounded-[3px] border ${
          picked ? 'border-acid bg-acid text-black' : 'border-slate-500'
        }`}
        aria-hidden="true"
      >
        {picked ? <CheckIcon className="h-2.5 w-2.5" /> : null}
      </span>
      {compact ? null : picked ? 'Elegido' : 'Elegir'}
    </button>
  )
}
