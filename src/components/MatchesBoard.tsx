import { useMemo, useState } from 'react'
import type { ParleyLeg, Sport, SportFilter } from '../types'
import { formatOdds } from '../utils/format'
import { formatKickoff, groupMatches, type MatchGroup } from '../utils/matches'
import { SPORTS_META, SPORT_ORDER } from '../utils/parley'
import { CheckIcon, ChevronDownIcon, SportIcon } from './icons'
import { CompetitionBadge, TeamCrest } from './TeamCrest'

interface MatchesBoardProps {
  selections: ParleyLeg[]
  /** Filtro de deporte del tablero: limita las pestañas visibles. */
  sport: SportFilter
  /** IDs de las selecciones que ya están en el constructor. */
  ticketIds: ReadonlySet<string>
  onToggleSelection: (selection: ParleyLeg) => void
  onOpenBuilder: () => void
}

/** Partidos visibles por liga antes de "Ver más". */
const MATCHES_PER_LEAGUE = 4

function chipLabel(leg: ParleyLeg): string {
  if (leg.market === 'Gana') return leg.selection
  if (leg.market === 'Gana o Empata') return `${leg.selection} o empate`
  if (leg.market === 'Ambos Marcan') return `Ambos marcan: ${leg.line}`
  if (leg.market === 'Tiro al Arco de Jugador') return `${leg.selection} · tiros ${leg.line}`
  if (leg.market === 'Tiros de Esquina') return `Esquinas ${leg.line}`
  if (leg.market === 'Amarillas') return `Amarillas ${leg.line}`
  return `Goles ${leg.line}`
}

function SourceTag({ live }: { live: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
        live ? 'bg-emerald-400/10 text-emerald-300' : 'bg-white/[0.05] text-slate-400'
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-400' : 'bg-slate-500'}`}
        aria-hidden="true"
      />
      {live ? 'En vivo' : 'Respaldo'}
    </span>
  )
}

function MatchRow({
  match,
  ticketIds,
  onToggleSelection,
}: {
  match: MatchGroup
  ticketIds: ReadonlySet<string>
  onToggleSelection: (selection: ParleyLeg) => void
}) {
  const kickoff = formatKickoff(match.inicio)
  const [day, time] = kickoff ? kickoff.split(/,\s*(?=[^,]*$)/) : [null, null]
  const escudos = match.selections.find((leg) => leg.escudos)?.escudos

  return (
    <li className="grid gap-3 px-4 py-3 sm:grid-cols-[88px_minmax(0,1fr)_minmax(0,1.3fr)] sm:items-center">
      <div className="flex items-center gap-2 sm:block">
        {kickoff ? (
          <>
            <p className="font-mono text-[12px] font-semibold text-slate-200">{time}</p>
            <p className="text-[11px] text-slate-500 capitalize">{day}</p>
          </>
        ) : (
          <p className="text-[11px] leading-snug text-slate-500">Sin horario</p>
        )}
      </div>

      <div className="min-w-0 space-y-1.5">
        {match.sides ? (
          [
            { name: match.sides.home, src: escudos?.local },
            { name: match.sides.away, src: escudos?.visitante },
          ].map((side) => (
            <p key={side.name} className="flex min-w-0 items-center gap-2">
              <TeamCrest name={side.name} sport={match.sport} src={side.src} size="md" />
              <span className="truncate text-[13px] font-medium text-slate-100">{side.name}</span>
            </p>
          ))
        ) : (
          <p className="truncate text-[13px] font-medium text-slate-100">{match.event}</p>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 sm:justify-end">
        {match.selections.map((leg) => {
          const selected = ticketIds.has(leg.id)
          return (
            <button
              key={leg.id}
              type="button"
              onClick={() => onToggleSelection(leg)}
              aria-pressed={selected}
              aria-label={`${selected ? 'Quitar' : 'Agregar'} ${leg.market} ${leg.line}, ${leg.selection}, cuota ${formatOdds(leg.odds)}, ${leg.esDatoReal ? 'en vivo' : 'respaldo'}`}
              title={`${leg.market} · ${leg.line} · ${leg.esDatoReal ? 'En vivo' : 'Respaldo'}`}
              className={`inline-flex max-w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none ${
                selected
                  ? 'border-acid/40 bg-acid/10 text-white'
                  : 'border-line bg-base/40 text-slate-300 hover:border-white/20 hover:text-white'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  leg.esDatoReal ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
                aria-hidden="true"
              />
              <span className="max-w-[160px] truncate text-[11.5px]">{chipLabel(leg)}</span>
              <span className="font-mono text-[12px] font-semibold text-white">
                {leg.odds.toFixed(2)}
              </span>
              {selected ? <CheckIcon className="h-3 w-3 shrink-0 text-acid" /> : null}
            </button>
          )
        })}
      </div>
    </li>
  )
}

export function MatchesBoard({
  selections,
  sport,
  ticketIds,
  onToggleSelection,
  onOpenBuilder,
}: MatchesBoardProps) {
  const groups = useMemo(() => groupMatches(selections), [selections])
  const sports = sport === 'todos' ? SPORT_ORDER : [sport]
  const [tab, setTab] = useState<Sport>(
    () => SPORT_ORDER.find((item) => groups[item].some((league) => league.matches.some((m) => m.live))) ?? 'futbol',
  )
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const activeSport = sports.includes(tab) ? tab : sports[0]
  const leagues = groups[activeSport]
  const hasLive = leagues.some((league) => league.matches.some((match) => match.live))
  const matchCount = (item: Sport) =>
    groups[item].reduce((total, league) => total + league.matches.length, 0)

  return (
    <section
      aria-labelledby="matches-title"
      className="mt-6 overflow-hidden rounded-xl border border-line bg-panel"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <h2 id="matches-title" className="text-[15px] font-semibold text-white">
            Partidos del día
          </h2>
          <p className="mt-0.5 text-[12px] text-slate-400">
            Toca una cuota para agregarla o quitarla del parley.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenBuilder}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-[12px] font-medium text-slate-300 transition-colors hover:border-white/20 hover:text-white focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
        >
          {ticketIds.size > 0 ? `Ver parley · ${ticketIds.size}` : 'Ir a Armar parley'}
          <ChevronDownIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Categorías"
        className="no-scrollbar flex gap-1 overflow-x-auto border-b border-line px-4"
      >
        {sports.map((item) => {
          const active = item === activeSport
          return (
            <button
              key={item}
              type="button"
              role="tab"
              id={`matches-tab-${item}`}
              aria-selected={active}
              aria-controls="matches-panel"
              onClick={() => setTab(item)}
              className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-acid/40 ${
                active
                  ? 'border-acid text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <SportIcon sport={item} className={`h-4 w-4 ${SPORTS_META[item].iconClass}`} />
              {SPORTS_META[item].label}
              <span className="font-mono text-[11px] text-slate-500">{matchCount(item)}</span>
            </button>
          )
        })}
      </div>

      <div id="matches-panel" role="tabpanel" aria-labelledby={`matches-tab-${activeSport}`}>
        {!hasLive && leagues.length > 0 ? (
          <p className="border-b border-line/70 bg-white/[0.02] px-4 py-2.5 text-[12px] text-slate-400">
            Sin cuotas en vivo de {SPORTS_META[activeSport].label} en este momento. Se muestran
            partidos de respaldo (datos de demostración, sin horario).
          </p>
        ) : null}

        {leagues.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-slate-400">
            No hay partidos disponibles de {SPORTS_META[activeSport].label}.
          </p>
        ) : (
          leagues.map((league) => {
            const leagueKey = `${activeSport}|${league.competition}`
            const live = league.matches.some((match) => match.live)
            const showAll = expanded[leagueKey] ?? false
            const visible = showAll ? league.matches : league.matches.slice(0, MATCHES_PER_LEAGUE)
            const hidden = league.matches.length - visible.length

            return (
              <div key={leagueKey} className="border-b border-line/70 last:border-b-0">
                <div className="flex items-center gap-2.5 bg-white/[0.015] px-4 py-2">
                  <CompetitionBadge competition={league.competition} />
                  <p className="truncate text-[12.5px] font-semibold text-slate-200">
                    {league.competition}
                  </p>
                  <SourceTag live={live} />
                  <span className="ml-auto font-mono text-[11px] text-slate-500">
                    {league.matches.length} {league.matches.length === 1 ? 'partido' : 'partidos'}
                  </span>
                </div>
                <ul className="divide-y divide-line/60">
                  {visible.map((match) => (
                    <MatchRow
                      key={match.key}
                      match={match}
                      ticketIds={ticketIds}
                      onToggleSelection={onToggleSelection}
                    />
                  ))}
                </ul>
                {hidden > 0 || showAll ? (
                  <button
                    type="button"
                    onClick={() =>
                      setExpanded((current) => ({ ...current, [leagueKey]: !showAll }))
                    }
                    className="w-full border-t border-line/60 px-4 py-2 text-left text-[12px] font-medium text-slate-400 transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
                  >
                    {showAll ? 'Ver menos' : `Ver ${hidden} más`}
                  </button>
                ) : null}
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
