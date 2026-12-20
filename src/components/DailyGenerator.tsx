import { useMemo, useState } from 'react'
import { useAgendaMatches } from '../hooks/useAgendaMatches'
import type { Parley, ParleyLeg, RiskFilter, Sport, SportFilter } from '../types'
import { agendaEstimatedSelections, buildFallbackProposals } from '../utils/fallbackProposals'
import { researchAgendaSelections } from '../services/agendaResearch'
import { formatCurrency, formatOdds } from '../utils/format'
import { RISK_ORDER, RISK_META, SPORTS_META, SPORT_ORDER } from '../utils/parley'
import { calculatePayout } from '../utils/parleyCalculator'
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
  /** Monto base en COP para mostrar el retorno de las propuestas de respaldo. */
  stake?: number
  /** Carga las patas de una propuesta de respaldo en "Armar parley". */
  onLoadProposal?: (legs: ParleyLeg[]) => void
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
  stake = 0,
  onLoadProposal,
}: DailyGeneratorProps) {
  const [message, setMessage] = useState<GeneratorMessage | null>(null)
  const [loading, setLoading] = useState(false)
  const scoped =
    sport === 'todos' ? selections : selections.filter((selection) => selection.sport === sport)
  // Solo cuentan partidos reales de hoy (hora de Colombia) que aún no empiezan.
  const today = todaySelections(scoped)
  const risks = risk === 'todos' ? RISK_ORDER : [risk]
  const sportLabel = sport === 'todos' ? 'todos los deportes' : SPORTS_META[sport].label
  const sports = useMemo<Sport[]>(() => (sport === 'todos' ? SPORT_ORDER : [sport]), [sport])
  // Agenda real (ESPN / calendario) de hoy y mañana: los partidos de la lista
  // prioritaria sin cuota de la API entran al generador con cuota estimada.
  const agenda = useAgendaMatches(sports, true)
  const agendaLegs = agendaEstimatedSelections(agenda.matches, selections, sports)
  const agendaEvents = new Set(agendaLegs.map((leg) => leg.event)).size
  // Modo respaldo: ni cuotas de la API ni partidos prioritarios de agenda
  // suficientes; se proponen parleys con cualquier partido de la agenda.
  const fallbackMode = today.events + agendaEvents < 2 && Boolean(onLoadProposal)
  const proposals = fallbackMode ? buildFallbackProposals(agenda.matches, sports, risks) : []

  async function handleGenerate() {
    let latestSelections = selections
    setLoading(true)
    if (onRequestSelections) {
      try {
        latestSelections = await onRequestSelections()
      } catch {
        // Si la consulta falla se generan con las selecciones ya cargadas.
      }
    }
    // Investigación previa de los partidos de agenda sin cuota de la API
    // (forma, goles, tabla y H2H): reemplaza el "Gana" con cuota genérica por
    // el pick con más respaldo y cuotas estimadas con datos. Nunca bloquea.
    let agendaSelections = agendaEstimatedSelections(agenda.matches, latestSelections, sports)
    let researched = 0
    let tight = 0
    try {
      const enriched = await researchAgendaSelections(agendaSelections, latestSelections, { limit: 16, timeoutMs: 5000 })
      agendaSelections = enriched.legs
      researched = enriched.researched
      tight = enriched.tight
    } catch {
      // Sin investigación: cuotas de referencia.
    } finally {
      setLoading(false)
    }

    const result = generateDailyParleys({
      selections: latestSelections,
      existingParleys,
      sport,
      risk,
      agendaSelections,
    })
    const researchNote =
      (researched > 0
        ? ` Investigación previa de ${researched} ${researched === 1 ? 'partido' : 'partidos'} de agenda (forma, goles, tabla y H2H).`
        : '') +
      (tight > 0
        ? ` En ${tight} ${tight === 1 ? 'cruce parejo' : 'cruces parejos'} se usan doble oportunidad, ambos marcan o goles en lugar de "Gana ML".`
        : '')
    if (result.parleys.length > 0) {
      onGenerate(result.parleys)
      setMessage({ text: `${result.message}${researchNote}`, tone: 'success' })
      return
    }
    setMessage({ text: result.message, tone: 'warning' })
  }

  const disabled = loading
  const excluded = today.withoutDate + today.otherDay + today.started

  return (
    <section
      id="generador-parleys"
      aria-label="Generador automático de parleys"
      className="mt-6 scroll-mt-4 min-w-0 overflow-hidden rounded-2xl border card-premium"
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
            </span>
            {agendaEvents > 0 ? (
              <span className="text-sky-300/90">
                {' '}
                + {agendaEvents === 1 ? '1 partido prioritario' : `${agendaEvents} partidos prioritarios`} de
                agenda con cuota estimada · editable
              </span>
            ) : null}{' '}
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
            ? 'Consultando cuotas e investigando partidos…'
            : today.events + agendaEvents < 2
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

      {fallbackMode ? (
        <div className="border-t border-amber-400/15 bg-amber-400/[0.03] px-4 py-3">
          <p className="text-[12px] font-semibold text-amber-200">
            Modo respaldo · cuotas estimadas, no de la API
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
            Ninguna API entregó cuotas para hoy ni mañana. Estas propuestas usan partidos reales de la
            agenda con cuotas de referencia: cárgalas en «Armar parley», ajusta cada cuota con la de tu
            casa y guárdalas.
          </p>
          {proposals.length === 0 ? (
            <p className="mt-2 text-[11px] text-slate-500">
              {agenda.loading
                ? 'Cargando la agenda de hoy y mañana…'
                : 'No hay partidos suficientes en la agenda: arma el parley a mano en «Armar parley» (Mercado libre).'}
            </p>
          ) : (
            <div className="mt-2.5 grid gap-2 md:grid-cols-3">
              {proposals.map((proposal) => {
                const meta = RISK_META[proposal.level]
                const payout = calculatePayout(stake, proposal.totalOdds)
                return (
                  <div key={proposal.level} className="min-w-0 rounded-xl border border-line bg-white/[0.02] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${meta.badgeClass}`}
                      >
                        <span className={`h-1 w-1 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                        {meta.shortLabel}
                      </span>
                      <span className="font-mono text-[12px] font-semibold text-white" title="Cuota total estimada">
                        {formatOdds(proposal.totalOdds)}
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {proposal.legs.map((leg) => (
                        <li key={leg.id} className="flex items-start justify-between gap-2 text-[11px] leading-snug">
                          <span className="min-w-0 text-slate-300">
                            <span className="block truncate text-slate-200">{leg.event}</span>
                            <span className="text-slate-500">
                              {leg.market} · {leg.market === 'Goles' || leg.market === 'Ambos Marcan' ? leg.line : leg.selection}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono text-sky-300/90" title="Cuota estimada · editable">
                            {formatOdds(leg.odds)} est.
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-[10.5px] text-slate-500">
                      {payout.stake > 0
                        ? `Retorno estimado: ${formatCurrency(payout.payout)} COP con ${formatCurrency(payout.stake)} COP`
                        : 'Define un monto base en COP para ver el retorno'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onLoadProposal?.(proposal.legs)}
                      className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line px-2.5 text-[11.5px] font-semibold text-slate-200 transition hover:border-white/25 hover:text-white focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
                    >
                      <PlusIcon className="h-3.5 w-3.5" />
                      Ajustar cuotas y guardar
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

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
