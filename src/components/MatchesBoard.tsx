import { useMemo, useState } from 'react'
import type { ParleyLeg, Sport, SportFilter } from '../types'
import { formatOdds } from '../utils/format'
import { formatKickoff, groupMatches, type MatchGroup } from '../utils/matches'
import { SPORTS_META, SPORT_ORDER } from '../utils/parley'
import { CheckIcon, ChevronDownIcon, SportIcon } from './icons'
import { CompetitionBadge, TeamCrest } from './TeamCrest'

interface MatchesBoardProps {
  selections: ParleyLeg[]
  /** Filtro de deporte del tablero: limita las categorías visibles. */
  sport: SportFilter
  /** IDs de las selecciones que ya están en el constructor. */
  ticketIds: ReadonlySet<string>
  onToggleSelection: (selection: ParleyLeg) => void
  onOpenBuilder: () => void
}

const OPEN_STORAGE_KEY = 'pronosticador-pro:agenda-abierta'
/** Ligas abiertas al entrar en una categoría. */
const OPEN_LEAGUES_BY_DEFAULT = 2
/** Partidos visibles por liga antes de "Ver más". */
const MATCHES_PER_LEAGUE = 5

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

function chipLabel(leg: ParleyLeg): string {
  if (leg.market === 'Gana') return leg.selection
  if (leg.market === 'Gana o Empata') return `${leg.selection} o empate`
  if (leg.market === 'Ambos Marcan') return `Ambos marcan ${leg.line}`
  if (leg.market === 'Tiro al Arco de Jugador') return `${leg.selection} tiros ${leg.line}`
  if (leg.market === 'Tiros de Esquina') return `Esquinas ${leg.line}`
  if (leg.market === 'Amarillas') return `Amarillas ${leg.line}`
  return `Goles ${leg.line}`
}

function LiveDot({ live }: { live: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
      <span
        className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-400' : 'bg-slate-600'}`}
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
  const parts = kickoff ? kickoff.split(/,\s*(?=[^,]*$)/) : []
  const day = parts.length === 2 ? parts[0] : null
  const time = parts.length === 2 ? parts[1] : kickoff
  const escudos = match.selections.find((leg) => leg.escudos)?.escudos

  return (
    <li className="grid gap-x-4 gap-y-1.5 rounded-md px-2 py-2 transition-colors hover:bg-white/[0.025] md:grid-cols-[72px_minmax(0,1fr)_auto] md:items-center">
      <p
        className="font-mono text-[11.5px] text-slate-400"
        title={kickoff ?? 'Sin horario: dato de respaldo'}
      >
        {time ? (
          <>
            <span className="text-slate-200">{time}</span>
            {day ? (
              <span className="ml-1.5 text-slate-500 capitalize md:ml-0 md:block md:text-[10.5px]">
                {day}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-slate-600">Sin horario</span>
        )}
      </p>

      <p className="flex min-w-0 items-center gap-2 text-[13px] text-slate-100">
        {match.sides ? (
          <>
            <TeamCrest name={match.sides.home} sport={match.sport} src={escudos?.local} size="sm" />
            <span className="truncate">{match.sides.home}</span>
            <span className="shrink-0 text-[11px] text-slate-600">vs</span>
            <TeamCrest
              name={match.sides.away}
              sport={match.sport}
              src={escudos?.visitante}
              size="sm"
            />
            <span className="truncate">{match.sides.away}</span>
          </>
        ) : (
          <span className="truncate">{match.event}</span>
        )}
      </p>

      <div className="flex flex-wrap gap-1 md:justify-end">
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
              className={`inline-flex max-w-full items-center gap-1.5 rounded px-2 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none ${
                selected
                  ? 'bg-acid/15 text-white ring-1 ring-acid/40'
                  : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              <span
                className={`h-1 w-1 shrink-0 rounded-full ${
                  leg.esDatoReal ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
                aria-hidden="true"
              />
              <span className="max-w-[150px] truncate text-[11.5px]">{chipLabel(leg)}</span>
              <span className="font-mono text-[11.5px] font-semibold text-white">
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
  const [open, setOpen] = useState(readOpen)
  const [tab, setTab] = useState<Sport>(
    () =>
      SPORT_ORDER.find((item) =>
        groups[item].some((league) => league.matches.some((match) => match.live)),
      ) ?? 'futbol',
  )
  /** Valor explícito por liga; sin valor, abierta solo si está entre las primeras. */
  const [leagueOpen, setLeagueOpen] = useState<Record<string, boolean>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const activeSport = sports.includes(tab) ? tab : sports[0]
  const leagues = groups[activeSport]
  const hasLive = leagues.some((league) => league.matches.some((match) => match.live))
  const matchCount = (item: Sport) =>
    groups[item].reduce((total, league) => total + league.matches.length, 0)
  const totalMatches = sports.reduce((total, item) => total + matchCount(item), 0)

  function toggleOpen() {
    setOpen((current) => {
      try {
        window.localStorage.setItem(OPEN_STORAGE_KEY, current ? '0' : '1')
      } catch {
        // Sin persistencia si el navegador la bloquea.
      }
      return !current
    })
  }

  return (
    <section aria-labelledby="matches-title" className="mt-6 border-y border-line">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <button
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          aria-controls="matches-content"
          className="group inline-flex items-center gap-2 rounded focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
        >
          <ChevronDownIcon
            className={`h-4 w-4 text-slate-500 transition-transform group-hover:text-slate-300 ${
              open ? '' : '-rotate-90'
            }`}
          />
          <h2 id="matches-title" className="text-[15px] font-semibold text-white">
            Partidos del día
          </h2>
          <span className="font-mono text-[12px] text-slate-500">{totalMatches}</span>
        </button>

        {open ? (
          <div
            role="tablist"
            aria-label="Categorías"
            className="no-scrollbar flex gap-0.5 overflow-x-auto rounded-md bg-white/[0.03] p-0.5"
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
                  aria-controls="matches-content"
                  onClick={() => setTab(item)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded px-2.5 py-1 text-[12.5px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none ${
                    active ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <SportIcon
                    sport={item}
                    className={`h-3.5 w-3.5 ${SPORTS_META[item].iconClass}`}
                  />
                  {SPORTS_META[item].label}
                  <span className="font-mono text-[11px] text-slate-500">{matchCount(item)}</span>
                </button>
              )
            })}
          </div>
        ) : null}

        <button
          type="button"
          onClick={onOpenBuilder}
          className="ml-auto text-[12.5px] font-medium text-slate-400 transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
        >
          {ticketIds.size > 0 ? `Ver parley (${ticketIds.size}) →` : 'Armar parley →'}
        </button>
      </div>

      {open ? (
        <div
          id="matches-content"
          role="tabpanel"
          aria-labelledby={`matches-tab-${activeSport}`}
          className="pb-3"
        >
          {!hasLive && leagues.length > 0 ? (
            <p className="mb-2 text-[12px] text-slate-500">
              Sin cuotas en vivo de {SPORTS_META[activeSport].label} ahora: se muestran partidos
              de respaldo (datos de demostración, sin horario).
            </p>
          ) : null}

          {leagues.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-slate-500">
              No hay partidos disponibles de {SPORTS_META[activeSport].label}.
            </p>
          ) : (
            leagues.map((league, index) => {
              const leagueKey = `${activeSport}|${league.competition}`
              const isOpen = leagueOpen[leagueKey] ?? index < OPEN_LEAGUES_BY_DEFAULT
              const live = league.matches.some((match) => match.live)
              const showAll = expanded[leagueKey] ?? false
              const visible = showAll
                ? league.matches
                : league.matches.slice(0, MATCHES_PER_LEAGUE)
              const hidden = league.matches.length - visible.length
              const panelId = `league-${activeSport}-${index}`

              return (
                <div key={leagueKey} className="border-t border-line/60 first:border-t-0">
                  <button
                    type="button"
                    onClick={() =>
                      setLeagueOpen((current) => ({ ...current, [leagueKey]: !isOpen }))
                    }
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    className="flex w-full items-center gap-2.5 px-2 py-2 text-left transition-colors hover:bg-white/[0.02] focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
                  >
                    <ChevronDownIcon
                      className={`h-3.5 w-3.5 text-slate-500 transition-transform ${
                        isOpen ? '' : '-rotate-90'
                      }`}
                    />
                    <CompetitionBadge competition={league.competition} />
                    <span className="truncate text-[13px] font-medium text-slate-200">
                      {league.competition}
                    </span>
                    <LiveDot live={live} />
                    <span className="ml-auto font-mono text-[11px] text-slate-500">
                      {league.matches.length}
                    </span>
                  </button>

                  {isOpen ? (
                    <div id={panelId}>
                      <ul>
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
                          className="px-2 py-1.5 text-[12px] text-slate-500 transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
                        >
                          {showAll ? 'Ver menos' : `Ver ${hidden} más`}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      ) : null}
    </section>
  )
}
