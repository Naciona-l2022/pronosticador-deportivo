import { useMemo, useState } from 'react'
import type { Market, ParleyLeg, Sport } from '../types'
import { formatOdds } from '../utils/format'
import {
  buildFreeLeg,
  freeLines,
  freeMarketEvents,
  freeMarketsFor,
  freeTargets,
  manualMatchEvent,
  manualMatchProblem,
  needsPlayer,
  type FreeTarget,
} from '../utils/freeMarket'
import { SPORTS_META } from '../utils/parley'
import { addDays, bogotaDateKey, formatRelativeKickoff } from '../utils/week'
import { PlusIcon } from './icons'

interface FreeMarketPanelProps {
  /** Selecciones reales de la ventana visible (deporte y fecha elegidos). */
  selections: ParleyLeg[]
  /** Equipo elegido en el filtro del constructor: preselecciona su partido. */
  team: string
  selectedIds: ReadonlySet<string>
  onAdd: (leg: ParleyLeg) => void
  /** Deportes visibles (filtro de la cabecera), para el partido escrito a mano. */
  sports: Sport[]
}

const labelClass = 'mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted uppercase'

function segmentClass(active: boolean): string {
  return `h-7 shrink-0 rounded-md border px-2.5 text-[11px] font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
    active
      ? 'border-white/15 bg-white/[0.08] text-white'
      : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
  }`
}

const selectClass =
  'h-8 w-full min-w-0 rounded-lg border border-white/10 bg-black/40 px-2 text-[11.5px] text-slate-100 outline-none transition focus:border-acid/50 focus:ring-2 focus:ring-acid/20'

/**
 * Mercado libre: cualquier mercado, equipo y línea sobre un partido real de
 * hoy/mañana. Usa la cuota real si la API tiene esa selección; Atajadas del
 * Arquero trae una cuota estimada editable; el resto se escribe a mano.
 */
export function FreeMarketPanel({ selections, team, selectedIds, onAdd, sports }: FreeMarketPanelProps) {
  const events = useMemo(() => freeMarketEvents(selections), [selections])
  // Partido escrito a mano: siempre disponible, y el único camino si la API y
  // la agenda no traen partidos (sin créditos o sin conexión).
  const [manualMode, setManualMode] = useState(false)
  const [todayKey] = useState(() => bogotaDateKey(Date.now()))
  const [manualSport, setManualSport] = useState<Sport | null>(null)
  const [manualHome, setManualHome] = useState('')
  const [manualAway, setManualAway] = useState('')
  const [manualDay, setManualDay] = useState<'hoy' | 'manana'>('hoy')
  const [manualTime, setManualTime] = useState('')
  const [eventKey, setEventKey] = useState('')
  const [market, setMarket] = useState<Market>('Atajadas del Arquero')
  const [target, setTarget] = useState<FreeTarget | null>(null)
  const [line, setLine] = useState('')
  const [player, setPlayer] = useState('')

  const typing = manualMode || events.length === 0
  const sportOptions = sports.length > 0 ? sports : (['futbol'] as Sport[])
  const activeSport = manualSport && sportOptions.includes(manualSport) ? manualSport : sportOptions[0]
  const manualInput = {
    sport: activeSport,
    home: manualHome,
    away: manualAway,
    dateKey: manualDay === 'hoy' ? todayKey : addDays(todayKey, 1),
    time: manualTime,
  }
  const manualProblem = manualMatchProblem(manualInput)
  // Mientras se escribe, una vista previa con nombres provisionales (no se agrega).
  const manualEvent =
    manualMatchEvent(manualInput) ??
    manualMatchEvent({
      ...manualInput,
      home: manualHome.trim().length >= 2 ? manualHome : 'Local',
      away: manualAway.trim().length >= 2 ? manualAway : 'Visitante',
      time: /^\d{2}:\d{2}$/.test(manualTime) ? manualTime : '12:00',
    })

  // Partido activo: el elegido, o el primero del equipo filtrado, o el primero.
  const teamEvent = team ? events.find((item) => item.home === team || item.away === team) : undefined
  // Sin elección, un partido de fútbol primero: es el que tiene todos los mercados.
  const listed =
    events.find((item) => item.key === eventKey) ??
    teamEvent ??
    events.find((item) => item.sport === 'futbol') ??
    events[0]
  const current = typing ? manualEvent : listed
  if (!current) return null

  const markets = freeMarketsFor(current.sport)
  const activeMarket = markets.includes(market) ? market : markets[0]
  const targets = freeTargets(activeMarket)
  // Con un equipo filtrado, la selección se centra en ese equipo.
  const preferred: FreeTarget | undefined =
    !typing && team && current.home === team ? 'home' : !typing && team && current.away === team ? 'away' : undefined
  const activeTarget = target && targets.includes(target)
    ? target
    : preferred && targets.includes(preferred)
      ? preferred
      : targets[0]
  const lines = freeLines(activeMarket, activeTarget)
  const activeLine = lines.includes(line) ? line : (lines.find((item) => item === 'Más de 2.5') ?? lines[0])
  const playerNeeded = needsPlayer(activeMarket)
  const missingPlayer = playerNeeded && player.trim().length < 2
  const blockedReason = typing && manualProblem ? manualProblem : missingPlayer ? 'Escribe el jugador' : null

  const leg = buildFreeLeg(
    current,
    { market: activeMarket, target: activeTarget, line: activeLine, player },
    selections,
  )
  const alreadyIn = selectedIds.has(leg.id)
  const targetLabel = (value: FreeTarget) =>
    value === 'partido'
      ? 'Partido completo'
      : activeMarket === 'Atajadas del Arquero'
        ? `Arquero de ${value === 'home' ? current.home : current.away}`
        : value === 'home'
          ? current.home
          : current.away

  return (
    <div className="space-y-2">
      {events.length > 0 ? (
        <div role="group" aria-label="Origen del partido" className="flex flex-wrap items-center gap-1">
          <button type="button" aria-pressed={!typing} onClick={() => setManualMode(false)} className={segmentClass(!typing)}>
            Partido de la lista
          </button>
          <button type="button" aria-pressed={typing} onClick={() => setManualMode(true)} className={segmentClass(typing)}>
            Escribir partido
          </button>
        </div>
      ) : (
        <p className="rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-100/90">
          Sin partidos de la API ni de la agenda por ahora: escribe el partido y la cuota de tu
          casa. El nivel y el retorno se calculan igual.
        </p>
      )}
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        {typing ? (
          <>
            <label className="min-w-0">
              <span className={labelClass}>Deporte</span>
              <select
                className={selectClass}
                value={activeSport}
                onChange={(event) => {
                  setManualMode(true)
                  setManualSport(event.target.value as Sport)
                }}
              >
                {sportOptions.map((item) => (
                  <option key={item} value={item}>
                    {SPORTS_META[item].label}
                  </option>
                ))}
              </select>
            </label>
            <div className="min-w-0">
              <span className={labelClass}>Día y hora (Colombia)</span>
              <div className="flex min-w-0 items-center gap-1">
                <button type="button" aria-pressed={manualDay === 'hoy'} onClick={() => {
                    setManualMode(true)
                    setManualDay('hoy')
                  }} className={segmentClass(manualDay === 'hoy')}>
                  Hoy
                </button>
                <button type="button" aria-pressed={manualDay === 'manana'} onClick={() => {
                    setManualMode(true)
                    setManualDay('manana')
                  }} className={segmentClass(manualDay === 'manana')}>
                  Mañana
                </button>
                <input
                  type="time"
                  value={manualTime}
                  onChange={(event) => {
                    setManualMode(true)
                    setManualTime(event.target.value)
                  }}
                  aria-label="Hora del partido (Colombia)"
                  className={`${selectClass} min-w-0 flex-1 font-mono`}
                />
              </div>
            </div>
            <label className="min-w-0">
              <span className={labelClass}>Local</span>
              <input
                type="text"
                value={manualHome}
                onChange={(event) => {
                  setManualMode(true)
                  setManualHome(event.target.value)
                }}
                placeholder="Equipo local"
                maxLength={40}
                className={`${selectClass} placeholder:text-slate-500`}
              />
            </label>
            <label className="min-w-0">
              <span className={labelClass}>Visitante</span>
              <input
                type="text"
                value={manualAway}
                onChange={(event) => {
                  setManualMode(true)
                  setManualAway(event.target.value)
                }}
                placeholder="Equipo visitante"
                maxLength={40}
                className={`${selectClass} placeholder:text-slate-500`}
              />
            </label>
          </>
        ) : (
          <label className="min-w-0 sm:col-span-2">
            <span className={labelClass}>Partido</span>
            <select className={selectClass} value={current.key} onChange={(event) => setEventKey(event.target.value)}>
              {events.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.event} · {formatRelativeKickoff(item.template.inicio)} COT
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="min-w-0">
          <span className="mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">Mercado</span>
          <select className={selectClass} value={activeMarket} onChange={(event) => setMarket(event.target.value as Market)}>
            {markets.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          <span className="mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">
            {activeMarket === 'Atajadas del Arquero' ? 'Arquero' : 'Equipo'}
          </span>
          <select className={selectClass} value={activeTarget} onChange={(event) => setTarget(event.target.value as FreeTarget)}>
            {targets.map((item) => (
              <option key={item} value={item}>
                {targetLabel(item)}
              </option>
            ))}
          </select>
        </label>
        {playerNeeded ? (
          <label className="min-w-0">
            <span className="mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">Jugador</span>
            <input
              type="text"
              value={player}
              onChange={(event) => setPlayer(event.target.value)}
              placeholder="Escribe el nombre"
              maxLength={40}
              className={`${selectClass} placeholder:text-slate-500`}
            />
          </label>
        ) : null}
        <label className="min-w-0">
          <span className="mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">Línea</span>
          <select className={selectClass} value={activeLine} onChange={(event) => setLine(event.target.value)}>
            {lines.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2.5 py-2">
        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate text-[11.5px] font-semibold text-slate-100">
            {leg.selection} · {leg.line}
          </p>
          <p className="mt-0.5 text-[10.5px] leading-snug">
            {leg.esDatoReal ? (
              <span className="font-semibold text-emerald-300">Cuota real · API {formatOdds(leg.odds)}</span>
            ) : leg.cuotaEstimada ? (
              <span className="text-sky-300">
                <span className="font-semibold">Cuota estimada {formatOdds(leg.odds)}</span> · referencia, no es de la
                API: edítala en el ticket con la de tu casa
              </span>
            ) : typing ? (
              <span className="text-amber-200/90">Partido escrito por ti: escribe la cuota de tu casa en el ticket</span>
            ) : (
              <span className="text-amber-200/90">
                La API no trae esta selección: escribe la cuota de tu casa en el ticket
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onAdd(leg)}
          disabled={alreadyIn || blockedReason !== null}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-acid/40 bg-acid/[0.12] px-3 text-[11.5px] font-semibold text-white transition hover:bg-acid/20 focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.03] disabled:text-slate-500"
        >
          <PlusIcon className="h-3 w-3" />
          {alreadyIn ? 'En el ticket' : (blockedReason ?? 'Agregar al ticket')}
        </button>
      </div>
    </div>
  )
}
