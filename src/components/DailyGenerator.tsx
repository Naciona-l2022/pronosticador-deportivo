import { useState } from 'react'
import type { Parley, ParleyLeg, RiskFilter, SportFilter } from '../types'
import { RISK_ORDER, RISK_META, SPORTS_META } from '../utils/parley'
import { generateDailyParleys } from '../utils/parleyGenerator'
import { PlusIcon, SparklesIcon } from './icons'

interface DailyGeneratorProps {
  selections: ParleyLeg[]
  existingParleys: Parley[]
  /** Deporte activo en los filtros del tablero. */
  sport: SportFilter
  /** Rango de riesgo activo en los filtros del tablero. */
  risk: RiskFilter
  /** Consulta la fuente deportiva (usa la caché si sigue vigente). */
  onRequestSelections?: () => Promise<ParleyLeg[]>
  onGenerate: (parleys: Parley[]) => void
}

interface GeneratorMessage {
  text: string
  tone: 'success' | 'warning'
}

export function DailyGenerator({
  selections,
  existingParleys,
  sport,
  risk,
  onRequestSelections,
  onGenerate,
}: DailyGeneratorProps) {
  const [message, setMessage] = useState<GeneratorMessage | null>(null)
  const [loading, setLoading] = useState(false)
  const scopedCount =
    sport === 'todos'
      ? selections.length
      : selections.filter((selection) => selection.sport === sport).length
  const risks = risk === 'todos' ? RISK_ORDER : [risk]
  const sportLabel = sport === 'todos' ? 'todos los deportes' : SPORTS_META[sport].label

  async function handleGenerate() {
    let latestSelections = selections
    if (onRequestSelections) {
      setLoading(true)
      try {
        latestSelections = await onRequestSelections()
      } catch {
        // Si la consulta falla se generan con las selecciones ya cargadas.
      } finally {
        setLoading(false)
      }
    }

    const result = generateDailyParleys({
      selections: latestSelections,
      existingParleys,
      sport,
      risk,
    })
    if (result.parleys.length > 0) {
      onGenerate(result.parleys)
      setMessage({ text: result.message, tone: 'success' })
      return
    }
    setMessage({ text: result.message, tone: 'warning' })
  }

  const disabled = scopedCount < 2 || loading

  return (
    <section
      aria-label="Generador automático de parleys"
      className="mt-5 overflow-hidden rounded-2xl border border-violet-400/25 bg-gradient-to-br from-violet-400/[0.07] via-panel/80 to-panel/80"
    >
      <div className="flex flex-wrap items-center gap-3 p-3.5 sm:p-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-violet-400/25 bg-violet-400/10 text-violet-300">
          <SparklesIcon className="h-4.5 w-4.5" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="font-display text-sm font-semibold text-white">
            Parleys del día
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
            Arma propuestas en{' '}
            {risks.map((level) => RISK_META[level].shortLabel).join(', ')} con{' '}
            {scopedCount} selecciones de {sportLabel}. No mezcla patas
            contradictorias del mismo partido.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={disabled}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-violet-300/30 bg-violet-400 px-3 text-[11.5px] font-bold text-[#160a22] transition hover:bg-violet-300 focus-visible:ring-2 focus-visible:ring-violet-200/70 focus-visible:outline-none disabled:cursor-not-allowed disabled:border-line disabled:bg-white/10 disabled:text-slate-500"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          {loading ? 'Consultando cuotas…' : 'Generar parleys del día'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-violet-400/15 px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {risks.map((level) => (
            <span
              key={level}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${RISK_META[level].badgeClass}`}
            >
              <span
                className={`h-1 w-1 rounded-full ${RISK_META[level].dotClass}`}
                aria-hidden="true"
              />
              {RISK_META[level].shortLabel} {RISK_META[level].range}
            </span>
          ))}
        </div>
        <p className="text-[10px] text-slate-500">
          Usa los filtros de deporte y riesgo de arriba para elegir qué generar.
        </p>
      </div>

      {message ? (
        <p
          role="status"
          className={`border-t px-4 py-2 text-[10.5px] leading-snug ${
            message.tone === 'success'
              ? 'border-emerald-400/15 bg-emerald-400/[0.06] text-emerald-200'
              : 'border-amber-400/15 bg-amber-400/[0.06] text-amber-200'
          }`}
        >
          {message.text}
        </p>
      ) : null}
    </section>
  )
}
