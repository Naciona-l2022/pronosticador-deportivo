import type { FormResult, ParleyLeg } from '../types'
import { formatOdds } from '../utils/format'
import { SPORTS_META } from '../utils/parley'
import { ChevronDownIcon, SportIcon } from './icons'

interface ParleyLegItemProps {
  leg: ParleyLeg
  index: number
}

const FORM_CLASS: Record<FormResult, string> = {
  V: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  E: 'border-slate-400/25 bg-slate-400/10 text-slate-300',
  D: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
}

export function ParleyLegItem({ leg, index }: ParleyLegItemProps) {
  const sport = SPORTS_META[leg.sport]
  const research = leg.investigacion

  return (
    <li className="p-3 transition-colors hover:bg-white/[0.025]">
      <div className="flex gap-2.5">
        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border border-line/80 bg-white/[0.04] font-mono text-[10px] text-slate-400">
          {index + 1}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p
              className="truncate text-[12.5px] font-semibold text-slate-100"
              title={leg.event}
            >
              {leg.event}
            </p>
            <span className="shrink-0 font-mono text-[12px] font-semibold text-white">
              {formatOdds(leg.odds)}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px]">
            <span className="inline-flex items-center gap-1 rounded border border-line/80 bg-white/[0.04] px-1.5 py-0.5 font-medium text-slate-300">
              <SportIcon sport={leg.sport} className={`h-3 w-3 ${sport.iconClass}`} />
              {leg.market}
            </span>
            <span className="rounded border border-white/[0.06] bg-white/[0.05] px-1.5 py-0.5 font-mono text-slate-300">
              {leg.line}
            </span>
            <span className="truncate text-slate-400">{leg.competition}</span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold whitespace-nowrap ${
                leg.esDatoReal
                  ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
                  : 'border-line/80 bg-white/[0.03] text-slate-400'
              }`}
              title={`Fuente: ${leg.fuenteDato}`}
            >
              {leg.esDatoReal ? 'En vivo' : 'Respaldo'}
            </span>
          </div>

          <p className="mt-1 text-[11.5px] leading-snug text-slate-300">{leg.selection}</p>

          {leg.note ? (
            <p className="mt-1.5 hidden border-l border-line pl-2 text-[10.5px] leading-snug text-slate-400 italic sm:block">
              {leg.note}
            </p>
          ) : null}

          {research ? (
            <details className="group/research mt-2">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-[10px] font-semibold text-slate-400 transition hover:text-acid focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none">
                <ChevronDownIcon className="h-3 w-3 transition-transform group-open/research:rotate-180" />
                Ver ficha de investigación
              </summary>

              <div className="mt-1.5 space-y-2 rounded-lg border border-line/70 bg-white/[0.025] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[9px] font-semibold tracking-[0.1em] text-muted uppercase">
                    Racha reciente
                  </span>
                  <span className="flex items-center gap-1" aria-label={`Racha: ${research.racha.join(' ')}`}>
                    {research.racha.map((result, position) => (
                      <span
                        key={`${result}-${position}`}
                        className={`grid h-4.5 w-4.5 place-items-center rounded border font-mono text-[9px] font-semibold ${FORM_CLASS[result]}`}
                      >
                        {result}
                      </span>
                    ))}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2 border-t border-line/60 pt-2">
                  <span className="text-[10px] leading-snug text-slate-400">
                    {research.promedioClave.etiqueta}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-white">
                    {research.promedioClave.valor}
                  </span>
                </div>

                <p className="text-[10px] leading-snug text-slate-400">
                  <span className="font-semibold text-slate-300">Contexto:</span>{' '}
                  {research.contexto}
                </p>
                <p className="border-l border-acid/40 pl-2 text-[10px] leading-snug text-slate-300">
                  {research.conclusion}
                </p>
                <p className="border-t border-line/60 pt-1.5 text-[9px] text-slate-500">
                  Fuente: {leg.fuenteDato}
                </p>
              </div>
            </details>
          ) : (
            <p className="mt-1.5 text-[9.5px] leading-snug text-slate-500">
              Sin ficha estadística: la fuente solo entrega cuotas.
            </p>
          )}
        </div>
      </div>
    </li>
  )
}
