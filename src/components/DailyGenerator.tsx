import { useState } from 'react'
import type { Parley, ParleyLeg, RiskFilter, SportFilter } from '../types'
import { RISK_ORDER, RISK_META, SPORTS_META } from '../utils/parley'
import { generateDailyParleys, todaySelections } from '../utils/parleyGenerator'
import { formatLongDay } from '../utils/week'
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
  const scoped =
    sport === 'todos' ? selections : selections.filter((selection) => selection.sport === sport)
  // Solo cuentan partidos reales de hoy (hora de Colombia) que aún no empiezan.
  const today = todaySelections(scoped)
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

  const disabled = loading
  const excluded = today.withoutDate + today.otherDay + today.started

  return (
    <section
      aria-label="Generador automático de parleys"
      className="mt-6 min-w-0 overflow-hidden rounded-2xl border card-premium"
    >
      <div className="flex flex-wrap items-center gap-3 p-3.5 sm:p-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-white/[0.03] text-slate-300">
          <SparklesIcon className="h-4.5 w-4.5" />
        </span>

        <div className="min-w-0 flex-1 basis-56">
          <p className="text-[15px] font-semibold text-white">
            Parleys del día
          </p>
          <p className="mt-0.5 text-[12px] leading-snug text-slate-400">
            Solo partidos reales de hoy, {formatLongDay(today.todayKey)}, y mañana (hora de
            Colombia) que aún no empiezan:{' '}
            <span className="font-semibold text-slate-200">
              {today.events === 1 ? '1 partido' : `${today.events} partidos`} ·{' '}
              {today.selections.length === 1
                ? '1 selección'
                : `${today.selections.length} selecciones`}
            </span>{' '}
            de {sportLabel} para{' '}
            {risks.map((level) => RISK_META[level].shortLabel).join(', ')}. Una pata por
            partido{sport === 'todos' ? '; combina los deportes disponibles' : `; solo ${sportLabel}`}.
            {excluded > 0 ? (
              <span className="text-slate-500">
                {' '}
                Fuera: {today.withoutDate > 0 ? `${today.withoutDate} de respaldo sin fecha` : null}
                {today.withoutDate > 0 && today.otherDay + today.started > 0 ? ' · ' : null}
                {today.otherDay > 0 ? `${today.otherDay} de otros días` : null}
                {today.otherDay > 0 && today.started > 0 ? ' · ' : null}
                {today.started > 0 ? `${today.started} ya iniciadas` : null}.
              </span>
            ) : null}
          </p>
        </div>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={disabled}
          className="inline-flex h-9 w-full shrink-0 items-center justify-center gap-1.5 rounded-lg bg-acid px-3.5 text-[12.5px] sm:w-auto font-semibold text-[#0b0e13] transition-colors hover:bg-[#8cc2ff] focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-slate-500"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          {loading
            ? 'Consultando cuotas…'
            : today.events < 2
              ? 'Buscar partidos de hoy y mañana'
              : sport === 'todos'
                ? 'Generar parleys'
                : `Generar parleys de ${sportLabel}`}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {risks.map((level) => (
            <span
              key={level}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${RISK_META[level].badgeClass}`}
            >
              <span
                className={`h-1 w-1 rounded-full ${RISK_META[level].dotClass}`}
                aria-hidden="true"
              />
              {RISK_META[level].shortLabel} {RISK_META[level].range}
            </span>
          ))}
        </div>
        <p className="text-[11px] text-slate-500">
          Usa los filtros de deporte y riesgo de arriba para elegir qué generar.
        </p>
      </div>

      {message ? (
        <p
          role="status"
          className={`border-t px-4 py-2 text-[11.5px] leading-snug ${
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
