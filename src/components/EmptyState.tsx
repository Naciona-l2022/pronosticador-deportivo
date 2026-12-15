import { FilterIcon } from './icons'

interface EmptyStateProps {
  /** Sin onReset no se muestra el botón de limpiar filtros. */
  onReset?: () => void
  title?: string
  message?: string
}

export function EmptyState({
  onReset,
  title = 'Sin parleys con estos filtros',
  message = 'Prueba con otro deporte, un rango de riesgo distinto o un término de búsqueda más corto.',
}: EmptyStateProps) {
  return (
    <div className="mt-10 flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-16 text-center">
      <div className="grid h-14 w-14 place-items-center rounded-xl border border-line bg-base/60 text-slate-500">
        <FilterIcon className="h-6 w-6" />
      </div>
      <h2 className="mt-4 text-lg font-semibold text-white">
        {title}
      </h2>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-400">
        {message}
      </p>
      {onReset ? (
        <button
          type="button"
          onClick={onReset}
          className="mt-5 inline-flex items-center gap-2 rounded-full bg-acid px-4 py-2 text-xs font-bold text-black transition hover:bg-acid/90 focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:ring-offset-2 focus-visible:ring-offset-base focus-visible:outline-none"
        >
          Limpiar filtros
        </button>
      ) : null}
    </div>
  )
}
