import { useMemo, useState } from 'react'
import type { Market, ParleyLeg } from '../types'
import { formatOdds } from '../utils/format'
import {
  buildFreeLeg,
  freeLines,
  freeMarketEvents,
  freeMarketsFor,
  freeTargets,
  needsPlayer,
  type FreeTarget,
} from '../utils/freeMarket'
import { formatRelativeKickoff } from '../utils/week'
import { PlusIcon } from './icons'

interface FreeMarketPanelProps {
  /** Selecciones reales de la ventana visible (deporte y fecha elegidos). */
  selections: ParleyLeg[]
  /** Equipo elegido en el filtro del constructor: preselecciona su partido. */
  team: string
  selectedIds: ReadonlySet<string>
  onAdd: (leg: ParleyLeg) => void
}

const selectClass =
  'h-8 w-full min-w-0 rounded-lg border border-white/10 bg-black/40 px-2 text-[11.5px] text-slate-100 outline-none transition focus:border-acid/50 focus:ring-2 focus:ring-acid/20'

/**
 * Mercado libre: cualquier mercado, equipo y línea sobre un partido real de
 * hoy/mañana. Usa la cuota real si la API tiene esa selección; Atajadas del
 * Arquero trae una cuota estimada editable; el resto se escribe a mano.
 */
export function FreeMarketPanel({ selections, team, selectedIds, onAdd }: FreeMarketPanelProps) {
  const events = useMemo(() => freeMarketEvents(selections), [selections])
  const [eventKey, setEventKey] = useState('')
  const [market, setMarket] = useState<Market>('Atajadas del Arquero')
  const [target, setTarget] = useState<FreeTarget | null>(null)
  const [line, setLine] = useState('')
  const [player, setPlayer] = useState('')

  // Partido activo: el elegido, o el primero del equipo filtrado, o el primero.
  const teamEvent = team ? events.find((item) => item.home === team || item.away === team) : undefined
  // Sin elección, un partido de fútbol primero: es el que tiene todos los mercados.
  const current =
    events.find((item) => item.key === eventKey) ??
    teamEvent ??
    events.find((item) => item.sport === 'futbol') ??
    events[0]
  if (!current) {
    return (
      <p className="rounded-lg border border-dashed border-white/10 bg-white/[0.02] px-2.5 py-2 text-[11px] text-slate-400">
        No hay partidos reales en esta ventana para armar un mercado libre.
      </p>
    )
  }

  const markets = freeMarketsFor(current.sport)
  const activeMarket = markets.includes(market) ? market : markets[0]
  const targets = freeTargets(activeMarket)
  // Con un equipo filtrado, la selección se centra en ese equipo.
  const preferred: FreeTarget | undefined =
    team && current.home === team ? 'home' : team && current.away === team ? 'away' : undefined
  const activeTarget = target && targets.includes(target)
    ? target
    : preferred && targets.includes(preferred)
      ? preferred
      : targets[0]
  const lines = freeLines(activeMarket, activeTarget)
  const activeLine = lines.includes(line) ? line : (lines.find((item) => item === 'Más de 2.5') ?? lines[0])
  const playerNeeded = needsPlayer(activeMarket)
  const missingPlayer = playerNeeded && player.trim().length < 2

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
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="min-w-0 sm:col-span-2">
          <span className="mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">Partido</span>
          <select className={selectClass} value={current.key} onChange={(event) => setEventKey(event.target.value)}>
            {events.map((item) => (
              <option key={item.key} value={item.key}>
                {item.event} · {formatRelativeKickoff(item.template.inicio)} COT
              </option>
            ))}
          </select>
        </label>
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
          disabled={alreadyIn || missingPlayer}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-acid/40 bg-acid/[0.12] px-3 text-[11.5px] font-semibold text-white transition hover:bg-acid/20 focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.03] disabled:text-slate-500"
        >
          <PlusIcon className="h-3 w-3" />
          {alreadyIn ? 'En el ticket' : missingPlayer ? 'Escribe el jugador' : 'Agregar al ticket'}
        </button>
      </div>
    </div>
  )
}
