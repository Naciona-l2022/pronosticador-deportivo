import type { SportsDataSnapshot } from '../services/sportsDataService'
import { RefreshIcon } from './icons'

interface DataSourceNoticeProps {
  snapshot: SportsDataSnapshot | null
  loading: boolean
  onRefresh: () => void
}

function formatFetchedAt(iso: string | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function DataSourceNotice({
  snapshot,
  loading,
  onRefresh,
}: DataSourceNoticeProps) {
  // Solo cuentan las cuotas reales: los datos de respaldo ya no se muestran.
  const realCount = snapshot?.realCount ?? 0
  const hasReal = realCount > 0
  const fetchedAt = formatFetchedAt(snapshot?.fetchedAt)

  // Cuotas reales tomadas de la copia guardada (sin créditos o sin respuesta de la API).
  const cached = hasReal && Boolean(snapshot?.cuotasEnCache)

  const label =
    loading && !snapshot
      ? 'Consultando API'
      : cached
        ? 'Cuotas en caché'
        : hasReal
          ? 'Cuotas reales'
          : 'Sin cuotas · cuota manual'

  const chipClass =
    hasReal && !loading && !cached
      ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
      : cached && !loading
        ? 'border-sky-400/30 bg-sky-400/10 text-sky-300'
        : 'border-amber-400/30 bg-amber-400/10 text-amber-300'

  const detail = loading
    ? 'Consultando la fuente deportiva…'
    : snapshot
      ? hasReal
        ? (snapshot.motivo ?? `${realCount} selecciones con cuotas reales de la API.`)
        : `${snapshot.motivo ?? 'Sin cuotas de la API.'} En "Armar parley" puedes agregar partidos de la agenda o escribir uno, con la cuota de tu casa.`
      : 'Sin datos de la API todavía.'

  return (
    <section
      aria-label="Fuente de los datos deportivos"
      className="mt-5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line/80 bg-panel px-3 py-2"
    >
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${chipClass}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            cached ? 'bg-sky-400' : hasReal ? 'bg-emerald-400' : 'bg-amber-400'
          }`}
          aria-hidden="true"
        />
        {label}
      </span>

      {/* basis-full en celular: el texto ocupa su propia línea y se parte. */}
      <p className="min-w-0 flex-1 basis-full text-[11.5px] leading-snug break-words text-slate-400 sm:basis-0">
        {detail}
        {!loading && snapshot && realCount > 0 ? (
          <span className="ml-1 font-mono text-slate-500">· {realCount} selecciones</span>
        ) : null}
      </p>

      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 sm:shrink-0">
        {!loading && snapshot?.desdeCache ? (
          <span className="font-mono text-[10.5px] whitespace-nowrap text-slate-500">
            Caché de sesión
          </span>
        ) : null}
        {!loading && snapshot?.peticionesRestantes != null ? (
          <span className="font-mono text-[10.5px] whitespace-nowrap text-slate-500">
            {snapshot.peticionesRestantes} peticiones restantes
          </span>
        ) : null}
        {fetchedAt ? (
          <span className="font-mono text-[10.5px] whitespace-nowrap text-slate-500">
            Actualizado {fetchedAt}
          </span>
        ) : null}
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Actualizar datos deportivos"
          className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-white/[0.03] px-2 text-[11px] font-semibold text-slate-300 transition hover:border-white/20 hover:text-white focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:text-slate-500"
        >
          <RefreshIcon className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>
    </section>
  )
}
