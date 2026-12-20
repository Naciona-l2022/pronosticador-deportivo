import type { FormResult, LegResearch, ResearchTeamLine } from '../types'
import { ChartIcon } from './icons'

/**
 * Resumen de la investigación previa de una pata: probabilidad estimada,
 * racha de los últimos 5, promedio de goles y motivo del pick. Solo se usa
 * con investigaciones reales (ESPN / API-Sports).
 */

const FORM_CLASS: Record<FormResult, string> = {
  V: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  E: 'border-slate-400/25 bg-slate-400/10 text-slate-300',
  D: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
}

export function FormChips({ form, label }: { form: FormResult[]; label?: string }) {
  if (form.length === 0) return <span className="text-[10.5px] text-slate-500">sin racha</span>
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${label ? `${label}: ` : ''}racha ${form.join(' ')}`}>
      {form.map((result, position) => (
        <span
          key={`${result}-${position}`}
          className={`grid h-4 w-4 place-items-center rounded border font-mono text-[9.5px] font-semibold ${FORM_CLASS[result]}`}
        >
          {result}
        </span>
      ))}
    </span>
  )
}

function probabilityText(value: number | null | undefined): string | null {
  return typeof value === 'number' ? `${Math.round(value * 100)}%` : null
}

function averageText(value: number | null): string {
  return value === null ? '—' : value.toFixed(1)
}

/** Línea corta para el ticket y la tarjeta del parley. */
export function ResearchLine({
  research,
  loading = false,
  empty = false,
  className = '',
}: {
  research: LegResearch | null | undefined
  loading?: boolean
  /** La investigación terminó sin datos suficientes. */
  empty?: boolean
  className?: string
}) {
  if (loading) {
    return (
      <p className={`flex items-center gap-1 text-[10px] leading-snug text-slate-500 ${className}`} aria-live="polite">
        <ChartIcon className="h-3 w-3 animate-pulse" />
        Investigando forma, goles, tabla y H2H…
      </p>
    )
  }
  if (!research?.real) {
    return empty ? (
      <p className={`text-[10px] leading-snug text-slate-500 ${className}`}>
        Sin estadísticas suficientes en ESPN / API-Sports: la cuota es solo una referencia.
      </p>
    ) : null
  }
  const probability = probabilityText(research.probabilidad)
  const unit = research.promedioClave.etiqueta.startsWith('Puntos') ? 'pts' : 'goles'
  return (
    <div className={`rounded-md border border-acid/15 bg-acid/[0.04] px-2 py-1.5 ${className}`}>
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10.5px] leading-snug text-slate-300">
        <ChartIcon className="h-3 w-3 shrink-0 text-acid" />
        {probability ? (
          <span className="font-mono font-semibold text-white" title="Probabilidad estimada con la investigación">
            {probability}
          </span>
        ) : null}
        {research.pick ? <span className="font-semibold text-slate-100">{research.pick}</span> : null}
        {research.racha.length > 0 ? <FormChips form={research.racha} label="Equipo del pick" /> : null}
        <span className="font-mono text-slate-400" title={research.promedioClave.etiqueta}>
          {research.promedioClave.valor} {unit}/partido
        </span>
      </p>
      <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-slate-400" title={research.conclusion}>
        {research.conclusion}
      </p>
    </div>
  )
}

function TeamRow({ team, unit }: { team: ResearchTeamLine; unit: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <span className="min-w-0 truncate text-[11px] font-semibold text-slate-200">
        {team.nombre}
        {team.puesto !== null ? <span className="font-normal text-slate-500"> · {team.puesto}.º</span> : null}
      </span>
      <span className="flex items-center gap-2">
        <FormChips form={team.racha} label={team.nombre} />
        <span className="font-mono text-[10.5px] text-slate-300" title={`${unit} a favor / en contra por partido`}>
          {averageText(team.golesFavor)} / {averageText(team.golesContra)}
        </span>
        {team.victorias !== null ? (
          <span className="font-mono text-[10.5px] text-slate-400" title="% de victorias de la temporada">
            {Math.round(team.victorias * 100)}% V
          </span>
        ) : null}
      </span>
    </div>
  )
}

/** Ficha completa (desplegable de la pata guardada). */
export function ResearchPanel({ research }: { research: LegResearch }) {
  const unit = research.promedioClave.etiqueta.startsWith('Puntos') ? 'Puntos' : 'Goles'
  const probability = probabilityText(research.probabilidad)
  return (
    <div className="space-y-2 rounded-lg border border-acid/20 bg-acid/[0.03] p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10.5px] font-semibold tracking-[0.1em] text-acid uppercase">Investigación previa · datos reales</p>
        {probability ? (
          <span className="rounded border border-acid/25 bg-acid/10 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white">
            {probability} estimado
          </span>
        ) : null}
      </div>
      {research.pick ? (
        <p className="text-[11px] text-slate-300">
          <span className="font-semibold text-slate-100">Pick:</span> {research.pick}
        </p>
      ) : null}
      {research.equipos ? (
        <div className="space-y-1.5 border-t border-line/60 pt-2">
          <p className="text-[10px] text-slate-500">Últimos 5 · {unit.toLowerCase()} a favor / en contra por partido</p>
          <TeamRow team={research.equipos.local} unit={unit} />
          <TeamRow team={research.equipos.visitante} unit={unit} />
        </div>
      ) : null}
      {research.tendencias && research.tendencias.length > 0 ? (
        <div className="space-y-1 border-t border-line/60 pt-2">
          {research.tendencias.map((item) => (
            <div key={item.etiqueta} className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] text-slate-400">{item.etiqueta}</span>
              <span className="shrink-0 font-mono text-[11px] font-semibold text-white">{item.valor}</span>
            </div>
          ))}
        </div>
      ) : null}
      {research.h2h ? (
        <p className="border-t border-line/60 pt-2 text-[11px] leading-snug text-slate-400">
          <span className="font-semibold text-slate-300">H2H:</span> {research.h2h}
        </p>
      ) : null}
      <p className="text-[11px] leading-snug text-slate-400">
        <span className="font-semibold text-slate-300">Contexto:</span> {research.contexto}
      </p>
      <p className="border-l border-acid/40 pl-2 text-[11px] leading-snug text-slate-300">{research.conclusion}</p>
      <p className="border-t border-line/60 pt-1.5 text-[10.5px] text-slate-500">
        Fuente: {research.fuente ?? 'ESPN'}
        {research.actualizado ? ` · consultado ${new Date(research.actualizado).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
        {' · '}la probabilidad es una estimación, no una garantía.
      </p>
    </div>
  )
}
