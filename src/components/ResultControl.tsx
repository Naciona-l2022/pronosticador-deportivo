import type { ParleyResultStatus } from '../types'
import { CheckIcon, XIcon } from './icons'

interface ResultControlProps {
  status: ParleyResultStatus
  onChange: (status: ParleyResultStatus) => void
  /** Título del parley, para etiquetas accesibles. */
  title: string
}

const OPTIONS: {
  id: ParleyResultStatus
  label: string
  activeClass: string
}[] = [
  {
    id: 'pendiente',
    label: 'Pendiente',
    activeClass: 'border-slate-400/40 bg-white/10 text-white',
  },
  {
    id: 'ganado',
    label: 'Ganado',
    activeClass: 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300',
  },
  {
    id: 'perdido',
    label: 'Perdido',
    activeClass: 'border-rose-400/40 bg-rose-400/15 text-rose-300',
  },
]

export function ResultControl({ status, onChange, title }: ResultControlProps) {
  return (
    <div>
      <p className="text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">
        Resultado
      </p>
      <div
        role="group"
        aria-label={`Resultado de ${title}`}
        className="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-line/80 bg-base/40 p-1"
      >
        {OPTIONS.map((option) => {
          const active = status === option.id
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onChange(option.id)}
              aria-pressed={active}
              className={`flex h-6 items-center justify-center gap-1 rounded-md border text-[10.5px] font-semibold transition focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
                active
                  ? option.activeClass
                  : 'border-transparent bg-transparent text-slate-500 hover:bg-white/[0.04] hover:text-slate-300'
              }`}
            >
              {option.id === 'ganado' ? <CheckIcon className="h-2.5 w-2.5" /> : null}
              {option.id === 'perdido' ? <XIcon className="h-2.5 w-2.5" /> : null}
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
