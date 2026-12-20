import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  activeMatches,
  fetchSouthAmericaWindow,
  loadMatchCenter,
  refreshLiveScores,
  sameTeam,
  type CenterMatch,
  type FeedNote,
  type LeagueOption,
  type MatchCenterSnapshot,
  type MatchSource,
  type MatchStatus,
  type RegionLeagueWindow,
  type SouthAmericaCountry,
} from '../services/matchCenterService'
import type { ParleyLeg, Sport, SportFilter } from '../types'
import { formatOdds } from '../utils/format'
import { parseEvent } from '../utils/matches'
import { SPORTS_META, SPORT_ORDER } from '../utils/parley'
import {
  addDays,
  bogotaDateKey,
  formatDayChip,
  formatLocalTime,
  formatRelativeKickoff,
  formatLongDay,
  formatWeekLabel,
  weekDays,
  weekStartKey,
} from '../utils/week'
import { CheckIcon, ChevronDownIcon, PlusIcon, RefreshIcon, SportIcon } from './icons'
import type { TicketLegRef } from './ParleyBuilder'
import { agendaManualLeg } from '../utils/agendaLegs'
import { CompetitionBadge, TeamCrest } from './TeamCrest'
import { MatchDetail } from './MatchDetail'
import { refFromCenterMatch, type MatchRef } from '../services/matchDetailService'
import { MatchPickBar, MatchPickToggle } from './MatchPickBar'
import { matchKeyOf } from '../utils/autoParley'
import { competitionTier, prioritySortKey } from '../utils/competitionPriority'

interface MatchCenterProps {
  /** Selecciones con cuota (API o respaldo) para enlazar con los partidos. */
  selections: ParleyLeg[]
  /** Filtro de deporte de la cabecera: si es un deporte, fija la categoría. */
  sport: SportFilter
  ticketLegs: TicketLegRef[]
  onTicketRequest: (selection: ParleyLeg, action: 'add' | 'remove' | 'replace') => void
  onOpenBuilder: () => void
  /** Se llama cuando cambian los resultados finales (para liquidar parleys). */
  onFinishedScores?: (signature: string) => void
  /** Día elegido en el selector (YYYY-MM-DD, hora de Colombia): sincroniza la lista de parleys. */
  onDayChange?: (dayKey: string) => void
  /** Lleva la vista a la lista de parleys del día elegido. */
  onShowDayParleys?: () => void
  /** Partidos marcados para "Armar parley con selección" (claves de matchKeyOf). */
  pickedKeys?: ReadonlySet<string>
  pickedCount?: number
  pickedHidden?: number
  buildingPicked?: boolean
  onTogglePick?: (match: MatchRef) => void
  onClearPicks?: () => void
  onBuildPicked?: () => void
}

type StatusTab = 'todos' | 'live' | 'finished' | 'upcoming'

const STATUS_TABS: { id: StatusTab; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'live', label: 'En vivo' },
  { id: 'finished', label: 'Finalizados' },
  { id: 'upcoming', label: 'Pendientes' },
]

const OPEN_STORAGE_KEY = 'pronosticador-pro:agenda-abierta'
/** Con partidos en juego o por empezar: refresco de marcadores cada 30 s (ESPN, gratis). */
const LIVE_POLL_MS = 30 * 1000
/** Sin partidos activos: solo se revisa si alguno está por empezar (sin red si no hay). */
const IDLE_POLL_MS = 60 * 1000

const clockFormatter = new Intl.DateTimeFormat('es-CO', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
})
const ROWS_PER_PAGE = 40
const SAME_MATCH_WINDOW_MS = 18 * 60 * 60 * 1000

const SOURCE_TAG: Record<MatchSource, { label: string; title: string; className: string }> = {
  espn: {
    label: 'ESPN',
    title: 'Marcador de ESPN (gratis): se actualiza cada 30 s con partidos en juego',
    className: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
  },
  odds_live: {
    label: 'Marcador API',
    title: 'Marcador o estado confirmado por The Odds API (scores)',
    className: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
  },
  odds_agenda: {
    label: 'Agenda',
    title: 'Horario de The Odds API (events), sin marcador',
    className: 'border-line/80 bg-white/[0.03] text-slate-400',
  },
  sportsdb: {
    label: 'Resultados',
    title: 'Agenda y resultados de TheSportsDB',
    className: 'border-sky-400/25 bg-sky-400/10 text-sky-300',
  },
}

const FEED_DOT: Record<FeedNote['state'], string> = {
  ok: 'bg-emerald-400',
  partial: 'bg-amber-400',
  error: 'bg-rose-400',
  skipped: 'bg-slate-500',
}

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

function matchesTab(status: MatchStatus, tab: StatusTab): boolean {
  if (tab === 'todos') return true
  if (tab === 'upcoming') return status === 'upcoming' || status === 'postponed'
  return status === tab
}

/** Selecciones reales con cuota (The Odds API) del mismo partido. */
function selectionsForMatch(match: CenterMatch, selections: ParleyLeg[]): ParleyLeg[] {
  return selections.filter((selection) => {
    if (!selection.esDatoReal || selection.sport !== match.sport || !selection.inicio) return false
    if (Math.abs(Date.parse(selection.inicio) - Date.parse(match.start)) > SAME_MATCH_WINDOW_MS) {
      return false
    }
    const sides = parseEvent(selection.event)
    return Boolean(sides && sameTeam(sides.home, match.home) && sameTeam(sides.away, match.away))
  })
}

/** Pata "equivalente" del partido para ordenar por prioridad de liga. */
function matchPriorityLeg(match: CenterMatch) {
  return { sport: match.sport, ligaKey: match.leagueKey, competition: match.leagueName, event: `${match.home} vs ${match.away}` }
}

function chipLabel(leg: ParleyLeg): string {
  if (leg.market === 'Gana') return leg.selection
  if (leg.market === 'Goles') return `Goles ${leg.line}`
  return `${leg.market} ${leg.line}`
}

/* ------------------------------------------------------------------ */

const COUNTRY_ORDER: SouthAmericaCountry[] = ['Colombia', 'Argentina', 'Brasil', 'Chile', 'CONMEBOL']

function windowText(league: RegionLeagueWindow): string {
  const parts: string[] = []
  if (league.today > 0) parts.push(`${league.today} hoy`)
  if (league.tomorrow > 0) parts.push(`${league.tomorrow} mañana`)
  return parts.join(' · ')
}

/**
 * Jornada de Sudamérica hoy y mañana (hora de Colombia), por país. Si una
 * liga no juega, se dice explícitamente (receso o fuera de fecha) para que no
 * parezca que un filtro la está ocultando.
 */
function SouthAmericaPanel({ leagues }: { leagues: RegionLeagueWindow[] | null }) {
  if (!leagues) {
    return (
      <p className="mx-3 mt-2.5 rounded-lg border border-line/70 bg-base/40 px-3 py-2 text-[11px] text-slate-400 sm:mx-4">
        Revisando la jornada de Sudamérica para hoy y mañana…
      </p>
    )
  }
  const byCountry = COUNTRY_ORDER.map((country) => ({
    country,
    leagues: leagues.filter((league) => league.country === country),
  })).filter((group) => group.leagues.length > 0)
  const withoutFeed = leagues.every((league) => !league.ok)
  const anyOdds = leagues.some((league) => league.oddsActive)

  return (
    <section
      aria-label="Jornada de Sudamérica hoy y mañana"
      className="mx-3 mt-2.5 rounded-lg border border-line/70 bg-base/40 px-3 py-2.5 sm:mx-4"
    >
      <p className="text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
        Sudamérica · hoy y mañana
      </p>
      {withoutFeed ? (
        <p className="mt-1 text-[11px] text-amber-200">
          ESPN no respondió: no se puede confirmar si hay partidos. Prueba con «Actualizar
          marcadores».
        </p>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {byCountry.map(({ country, leagues: countryLeagues }) => {
            const playing = countryLeagues.filter((league) => league.today + league.tomorrow > 0)
            return (
              <li key={country} className="flex gap-2 text-[11px] leading-snug">
                <span className="w-[4.8rem] shrink-0 font-semibold text-slate-200">{country}</span>
                {playing.length === 0 ? (
                  <span className="text-slate-400">
                    Sin partidos programados hoy ni mañana (receso o fuera de fecha).
                  </span>
                ) : (
                  <span className="min-w-0 text-slate-300">
                    {playing.map((league, index) => (
                      <span key={league.key}>
                        {index > 0 ? ' · ' : null}
                        <span className="font-semibold text-slate-100">{league.name}</span>:{' '}
                        {windowText(league)}
                        {league.next ? (
                          <span className="text-slate-400">
                            {' '}
                            (próximo: {league.next.home} vs {league.next.away},{' '}
                            {bogotaDateKey(league.next.start) === bogotaDateKey(Date.now()) ? 'hoy' : 'mañana'}{' '}
                            {formatLocalTime(league.next.start)})
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-1.5 text-[10.5px] leading-snug text-slate-500">
        Agenda y marcador de ESPN.{' '}
        {anyOdds
          ? 'Solo las ligas con temporada activa en The Odds API tienen cuotas reales.'
          : 'Ahora ninguna liga sudamericana tiene cuotas reales en The Odds API (Colombia no tiene cobertura; Argentina, Brasil y CONMEBOL están en receso).'}{' '}
        Puedes sumar un partido con «+ Parley» con cuota estimada · editable.
      </p>
    </section>
  )
}

/** Fecha y hora local del partido: "Hoy · 13:00", "Mañana · 15:00"… */
function KickoffLine({ start }: { start: string }) {
  return (
    <time dateTime={start} className="mt-0.5 block text-[10.5px] leading-tight font-semibold text-slate-300">
      {formatRelativeKickoff(start)}
    </time>
  )
}

function StatusCell({ match }: { match: CenterMatch }) {
  if (match.status === 'live') {
    return (
      <div className="leading-tight">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-300">
          <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-60" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-rose-400" />
          </span>
          En vivo
        </span>
        {match.detail ? (
          <span className="mt-0.5 block font-mono text-[11px] text-rose-200/80">{match.detail}</span>
        ) : null}
        <KickoffLine start={match.start} />
      </div>
    )
  }
  if (match.status === 'finished' || match.status === 'postponed') {
    return (
      <div className="leading-tight">
        <span
          className={`text-[11px] font-semibold ${
            match.status === 'finished' ? 'text-slate-400' : 'text-amber-300'
          }`}
        >
          {match.status === 'finished' ? 'Finalizado' : 'Aplazado'}
        </span>
        <KickoffLine start={match.start} />
      </div>
    )
  }
  return (
    <div className="leading-tight">
      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        Pendiente
      </span>
      <KickoffLine start={match.start} />
      {match.status === 'unknown' ? (
        <span className="mt-0.5 block text-[10px] text-slate-500" title="El feed no confirma el estado">
          Sin confirmar
        </span>
      ) : null}
    </div>
  )
}

function TeamLine({
  name,
  badge,
  sport,
  score,
  winner,
  showScore,
}: {
  name: string
  badge: string | null
  sport: Sport
  score: number | null
  winner: boolean
  showScore: boolean
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <TeamCrest name={name} sport={sport} src={badge} size="sm" />
      <span
        className={`min-w-0 flex-1 truncate text-[12.5px] ${
          winner ? 'font-semibold text-white' : 'text-slate-300'
        }`}
      >
        {name}
      </span>
      {showScore ? (
        <span
          className={`w-6 shrink-0 text-right font-mono text-[13px] tabular-nums ${
            winner ? 'font-bold text-white' : 'text-slate-400'
          }`}
        >
          {score ?? '–'}
        </span>
      ) : null}
    </div>
  )
}

function MatchRow({
  match,
  selections,
  ticketIds,
  onPick,
  onOpen,
  picked,
  onTogglePick,
}: {
  match: CenterMatch
  selections: ParleyLeg[]
  ticketIds: ReadonlySet<string>
  onPick: (selection: ParleyLeg) => void
  onOpen: (match: CenterMatch) => void
  picked: boolean
  onTogglePick?: (match: CenterMatch) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const showScore =
    (match.status === 'live' || match.status === 'finished') &&
    (match.homeScore !== null || match.awayScore !== null)
  const finished = match.status === 'finished' && match.homeScore !== null && match.awayScore !== null
  const homeWins = finished && (match.homeScore as number) > (match.awayScore as number)
  const awayWins = finished && (match.awayScore as number) > (match.homeScore as number)
  const canBet = match.status === 'upcoming'
  const linked = canBet ? selectionsForMatch(match, selections) : []
  const options = linked.length > 0 ? linked : canBet ? [agendaManualLeg(match, 'home'), agendaManualLeg(match, 'away')] : []
  const inTicket = options.filter((option) => ticketIds.has(option.id)).length
  const tag = SOURCE_TAG[match.source]

  return (
    <li className="border-t border-line/50 first:border-t-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 sm:px-4">
        <button
          type="button"
          onClick={() => onOpen(match)}
          aria-label={`Ver ficha de ${match.home} vs ${match.away}: resumen, predicciones, cuotas y alineaciones`}
          className="-mx-1.5 grid min-w-0 grid-cols-[5.25rem_minmax(0,1fr)] items-center gap-x-3 rounded-lg px-1.5 py-0.5 text-left transition hover:bg-white/[0.03] focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
        >
        <StatusCell match={match} />
        <div className="min-w-0 space-y-1">
          <TeamLine
            name={match.home}
            badge={match.homeBadge}
            sport={match.sport}
            score={match.homeScore}
            winner={homeWins}
            showScore={showScore}
          />
          <TeamLine
            name={match.away}
            badge={match.awayBadge}
            sport={match.sport}
            score={match.awayScore}
            winner={awayWins}
            showScore={showScore}
          />
        </div>
        </button>
        <div className="flex flex-col items-end gap-1.5">
          <span
            className={`rounded border px-1.5 py-px text-[10px] font-semibold whitespace-nowrap ${tag.className}`}
            title={`${tag.title}${match.sources.length > 1 ? ' · combinado con otra fuente' : ''}`}
          >
            {tag.label}
          </span>
          {canBet && onTogglePick ? (
            <MatchPickToggle picked={picked} onToggle={() => onTogglePick(match)} label={`${match.home} vs ${match.away}`} />
          ) : null}
          {canBet ? (
            <button
              type="button"
              onClick={() => setExpanded((current) => !current)}
              aria-expanded={expanded}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
                inTicket > 0
                  ? 'border-acid/35 bg-acid/10 text-acid'
                  : 'border-line text-slate-300 hover:border-white/25 hover:text-white'
              }`}
            >
              {inTicket > 0 ? <CheckIcon className="h-3 w-3" /> : <PlusIcon className="h-3 w-3" />}
              Parley
            </button>
          ) : null}
        </div>
      </div>

      {expanded && canBet ? (
        <div className="border-t border-line/40 bg-base/40 px-3 py-2 sm:px-4">
          <p className="text-[10.5px] text-slate-500">
            {linked.length > 0
              ? 'Cuotas reales de The Odds API (mediana entre casas):'
              : 'Sin cuota de la API para este partido (o la API está limitando peticiones): ganador con cuota estimada · editable en el constructor.'}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {options.map((option) => {
              const selected = ticketIds.has(option.id)
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onPick(option)}
                  aria-pressed={selected}
                  className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border px-2 text-[11px] transition focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none ${
                    selected
                      ? 'border-acid/40 bg-acid/10 text-acid'
                      : 'border-line bg-panel text-slate-200 hover:border-white/25'
                  }`}
                >
                  {selected ? <CheckIcon className="h-3 w-3 shrink-0" /> : null}
                  <span className="truncate">
                    {option.cuotaManual ? `Gana ${option.selection}` : chipLabel(option)}
                  </span>
                  <span
                    className={`shrink-0 font-mono font-semibold ${
                      option.cuotaManual ? 'text-amber-200/90' : ''
                    }`}
                  >
                    {option.cuotaManual ? (option.odds > 1 ? `≈${formatOdds(option.odds)} est.` : 'cuota manual') : formatOdds(option.odds)}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </li>
  )
}

function LeagueHeader({
  name,
  badge,
  sport,
  count,
  live,
  open,
  priority,
  onToggle,
}: {
  name: string
  badge: string | null
  sport: Sport
  count: number
  live: number
  open: boolean
  priority: boolean
  onToggle: () => void
}) {
  const [failed, setFailed] = useState(false)
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex w-full items-center gap-2 bg-white/[0.02] px-3 py-2 text-left transition hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none sm:px-4"
    >
      {badge && !failed ? (
        <img
          src={`${badge}/tiny`}
          alt=""
          width={16}
          height={16}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-4 w-4 shrink-0 object-contain"
        />
      ) : sport === 'tenis' ? (
        <SportIcon sport="tenis" className="h-4 w-4" />
      ) : (
        <CompetitionBadge competition={name} />
      )}
      <span className="min-w-0 truncate text-[12px] font-semibold text-slate-200">{name}</span>
      {priority ? (
        <span className="shrink-0 rounded-full border border-gold/30 bg-gold/[0.08] px-1.5 py-px text-[9.5px] font-semibold text-gold" title="Liga prioritaria">
          Principal
        </span>
      ) : null}
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {live > 0 ? (
          <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-rose-300">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
            {live} en vivo
          </span>
        ) : null}
        <span className="font-mono text-[10.5px] text-slate-500">{count}</span>
        <ChevronDownIcon className={`h-3.5 w-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </span>
    </button>
  )
}

/* ------------------------------------------------------------------ */

export function MatchCenter({
  selections,
  sport,
  ticketLegs,
  onTicketRequest,
  onOpenBuilder,
  onFinishedScores,
  onDayChange,
  onShowDayParleys,
  pickedKeys,
  pickedCount = 0,
  pickedHidden = 0,
  buildingPicked = false,
  onTogglePick,
  onClearPicks,
  onBuildPicked,
}: MatchCenterProps) {
  // Fecha de hoy (Bogotá) fijada al montar.
  const [todayKey] = useState(() => bogotaDateKey(Date.now()))
  // API-Sports (respaldo de cuotas) aparece en "Fuentes" solo si entregó datos.
  const apiSportsLive = selections.some((selection) => selection.esDatoReal && selection.proveedor === 'API-Sports')
  const [open, setOpen] = useState(readOpen)
  const [chosenSport, setChosenSport] = useState<Sport>('futbol')
  const [leagueKey, setLeagueKey] = useState('all')
  const [tab, setTab] = useState<StatusTab>('todos')
  const [weekStart, setWeekStart] = useState(() => weekStartKey(todayKey))
  const [day, setDay] = useState<string | 'week'>(todayKey)
  const [reload, setReload] = useState({ nonce: 0, force: false })
  const [snapshot, setSnapshot] = useState<MatchCenterSnapshot | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [pollTick, setPollTick] = useState(0)
  const [pendingSwap, setPendingSwap] = useState<ParleyLeg | null>(null)
  const [visibleRows, setVisibleRows] = useState(ROWS_PER_PAGE)
  const [southAmerica, setSouthAmerica] = useState<{ signature: string; leagues: RegionLeagueWindow[] } | null>(null)
  // Ficha del partido abierta y acordeones de liga abiertos/cerrados a mano.
  const [detailMatch, setDetailMatch] = useState<CenterMatch | null>(null)
  const [leagueOpen, setLeagueOpen] = useState<Record<string, boolean>>({})
  const closeDetail = useCallback(() => setDetailMatch(null), [])

  const category: Sport = sport === 'todos' ? chosenSport : sport
  const [previousCategory, setPreviousCategory] = useState(category)
  if (previousCategory !== category) {
    setPreviousCategory(category)
    setLeagueKey('all')
    setSnapshot(null)
    setVisibleRows(ROWS_PER_PAGE)
  }

  useEffect(() => {
    try {
      window.localStorage.setItem(OPEN_STORAGE_KEY, open ? '1' : '0')
    } catch {
      // Sin persistencia si el navegador la bloquea.
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    // "Actualizar marcadores" mantiene la vista actual hasta tener todo nuevo.
    const silent = reload.force
    return loadMatchCenter({ sport: category, weekStart, leagueKey, force: reload.force }, (next) => {
      if (!silent || !next.loading) setSnapshot(next)
      if (!next.loading) setRefreshing(false)
    })
  }, [open, category, weekStart, leagueKey, reload])

  const current = snapshot && snapshot.sport === category && snapshot.weekStart === weekStart ? snapshot : null
  const hasLive = Boolean(current?.matches.some((match) => match.status === 'live'))

  // Refresco en segundo plano solo de los partidos activos, con la pestaña visible.
  useEffect(() => {
    if (!open || !current || current.loading) return
    if (weekStart !== weekStartKey(bogotaDateKey(Date.now()))) return
    const delay = activeMatches(current.matches).length > 0 ? LIVE_POLL_MS : IDLE_POLL_MS
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== 'visible') {
        setPollTick((value) => value + 1)
        return
      }
      void refreshLiveScores(current).then((next) =>
        setSnapshot((previous) =>
          previous &&
          !previous.loading &&
          previous.sport === next.sport &&
          previous.weekStart === next.weekStart
            ? { ...next, feeds: previous.feeds, leagues: previous.leagues }
            : previous,
        ),
      )
    }, delay)
    return () => window.clearTimeout(timer)
  }, [open, current, weekStart, pollTick])

  // Resultados finales nuevos → se avisa para liquidar parleys enseguida.
  const finishedSignature = useMemo(
    () =>
      (current?.matches ?? [])
        .filter((match) => match.status === 'finished' && match.homeScore !== null)
        .map((match) => `${match.id}:${match.homeScore}-${match.awayScore}`)
        .sort()
        .join('|'),
    [current],
  )
  useEffect(() => {
    if (finishedSignature) onFinishedScores?.(finishedSignature)
  }, [finishedSignature, onFinishedScores])

  const ticketIds = useMemo(() => new Set(ticketLegs.map((leg) => leg.id)), [ticketLegs])
  const ticketSports = useMemo(() => new Set(ticketLegs.map((leg) => leg.sport)), [ticketLegs])

  const leagues = useMemo(() => current?.leagues ?? [], [current])

  // Jornada de Sudamérica (hoy y mañana) para el aviso de transparencia.
  const southAmericaLeagues = useMemo(
    () => leagues.filter((league) => league.group === 'Sudamérica'),
    [leagues],
  )
  const southAmericaSignature = `${reload.nonce}|${southAmericaLeagues.map((league) => `${league.key}:${league.oddsKey ?? '-'}`).join(',')}`
  useEffect(() => {
    if (!open || category !== 'futbol' || southAmericaLeagues.length === 0) return
    let active = true
    void fetchSouthAmericaWindow(southAmericaLeagues).then((result) => {
      if (active) setSouthAmerica({ signature: southAmericaSignature, leagues: result })
    })
    return () => {
      active = false
    }
    // La firma resume las ligas: evita repetir la consulta en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, category, southAmericaSignature])
  const southAmericaWindow =
    southAmerica && southAmerica.signature === southAmericaSignature ? southAmerica.leagues : null
  const selectedLeague = leagues.find((league) => league.key === leagueKey) ?? null
  const showSouthAmerica =
    category === 'futbol' &&
    southAmericaLeagues.length > 0 &&
    (leagueKey === 'all' || selectedLeague?.group === 'Sudamérica')
  const leagueGroups = useMemo(() => {
    const groups = new Map<string, LeagueOption[]>()
    for (const league of leagues) groups.set(league.group, [...(groups.get(league.group) ?? []), league])
    return [...groups.entries()]
  }, [leagues])

  const leagueMatches = useMemo(
    () =>
      (current?.matches ?? []).filter(
        (match) => leagueKey === 'all' || match.leagueKey === leagueKey,
      ),
    [current, leagueKey],
  )
  const dayMatches = useMemo(
    () =>
      day === 'week'
        ? leagueMatches
        : leagueMatches.filter((match) => bogotaDateKey(match.start) === day),
    [leagueMatches, day],
  )
  const tabCounts = useMemo(() => {
    const counts: Record<StatusTab, number> = { todos: 0, live: 0, finished: 0, upcoming: 0 }
    for (const match of dayMatches) {
      for (const status of STATUS_TABS) if (matchesTab(match.status, status.id)) counts[status.id] += 1
    }
    return counts
  }, [dayMatches])
  const dayCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const match of leagueMatches) {
      const key = bogotaDateKey(match.start)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }, [leagueMatches])

  // Día → ligas principales primero (LaLiga, Premier League, … NBA) → hora.
  const visible = useMemo(
    () =>
      dayMatches
        .filter((match) => matchesTab(match.status, tab))
        .map((match) => ({ match, day: bogotaDateKey(match.start), rank: prioritySortKey(matchPriorityLeg(match)) }))
        .sort(
          (a, b) =>
            a.day.localeCompare(b.day) ||
            a.rank - b.rank ||
            a.match.leagueName.localeCompare(b.match.leagueName) ||
            Date.parse(a.match.start) - Date.parse(b.match.start),
        )
        .map((item) => item.match),
    [dayMatches, tab],
  )
  const shown = visible.slice(0, visibleRows)

  // Día → liga → partidos.
  const sections = useMemo(() => {
    const byDay = new Map<string, Map<string, CenterMatch[]>>()
    for (const match of shown) {
      const dayKey = bogotaDateKey(match.start)
      const leaguesOfDay = byDay.get(dayKey) ?? new Map<string, CenterMatch[]>()
      leaguesOfDay.set(match.leagueKey, [...(leaguesOfDay.get(match.leagueKey) ?? []), match])
      byDay.set(dayKey, leaguesOfDay)
    }
    return [...byDay.entries()]
  }, [shown])

  const days = weekDays(weekStart)
  const sportCount = ticketLegs.length

  function pick(selection: ParleyLeg) {
    if (ticketIds.has(selection.id)) {
      onTicketRequest(selection, 'remove')
      return
    }
    // Un parley del centro no mezcla deportes: se pide confirmación.
    const others = [...ticketSports].filter((value) => value !== selection.sport)
    if (others.length > 0) {
      setPendingSwap(selection)
      return
    }
    onTicketRequest(selection, 'add')
  }

  function moveWeek(delta: number) {
    const next = addDays(weekStart, delta * 7)
    setWeekStart(next)
    const backToToday = weekStartKey(todayKey) === next
    setDay(backToToday ? todayKey : 'week')
    if (backToToday) onDayChange?.(todayKey)
    setVisibleRows(ROWS_PER_PAGE)
  }

  function goToday() {
    setWeekStart(weekStartKey(todayKey))
    setDay(todayKey)
    onDayChange?.(todayKey)
    setVisibleRows(ROWS_PER_PAGE)
  }

  const otherSportsLabel = [...ticketSports]
    .filter((value) => value !== pendingSwap?.sport)
    .map((value) => SPORTS_META[value].label)
    .join(' y ')

  // Confirmación de cambio de deporte (también dentro de la ficha).
  const swapAlert = pendingSwap ? (
    <div className="mx-3 mt-3 rounded-lg border border-amber-400/25 bg-amber-400/[0.07] p-2.5 sm:mx-4" role="alert">
      <p className="text-[11.5px] leading-snug text-amber-100">
        Tu parley tiene patas de {otherSportsLabel}. Desde el centro no se mezclan
        deportes: ¿vaciar el parley y empezar con{' '}
        <span className="font-semibold">{pendingSwap.selection}</span> (
        {SPORTS_META[pendingSwap.sport].label})?
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            onTicketRequest(pendingSwap, 'replace')
            setPendingSwap(null)
          }}
          className="h-8 rounded-lg bg-acid px-3 text-[11.5px] font-bold text-black hover:bg-[#8cc2ff]"
        >
          Vaciar parley y agregar
        </button>
        <button
          type="button"
          onClick={() => setPendingSwap(null)}
          className="h-8 rounded-lg border border-line px-3 text-[11.5px] font-semibold text-slate-300 hover:text-white"
        >
          Cancelar
        </button>
      </div>
    </div>
  ) : null

  return (
    <section
      aria-labelledby="centro-partidos-titulo"
      className="mt-6 min-w-0 overflow-hidden rounded-2xl border card-premium"
    >
      <div className="flex items-center gap-3 p-3.5 sm:p-4">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="centro-partidos-panel"
          className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none"
        >
          <span className="min-w-0">
            <span id="centro-partidos-titulo" className="flex items-center gap-2 text-[15px] font-semibold text-white">
              Centro de partidos
              {hasLive ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-400/10 px-1.5 py-px text-[10px] font-semibold text-rose-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
                  En vivo
                </span>
              ) : null}
            </span>
            <span className="mt-0.5 block truncate text-[11px] text-slate-400">
              Marcadores, resultados y agenda · semana {formatWeekLabel(weekStart)}
            </span>
          </span>
          <ChevronDownIcon
            className={`ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>
        {open ? (
          <button
            type="button"
            onClick={() => {
              setRefreshing(true)
              setReload((value) => ({ nonce: value.nonce + 1, force: true }))
            }}
            disabled={refreshing || current?.loading}
            title="Vuelve a consultar marcadores y agenda (The Odds API /scores como mucho cada 60 s)"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[11.5px] font-semibold text-slate-300 transition hover:border-white/25 hover:text-white focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none disabled:opacity-60"
          >
            <RefreshIcon
              className={`h-3.5 w-3.5 ${refreshing || current?.loading ? 'animate-spin' : ''}`}
            />
            <span className="sm:hidden">Actualizar</span>
            <span className="hidden sm:inline">Actualizar marcadores</span>
          </button>
        ) : null}
      </div>

      {open ? (
        <div id="centro-partidos-panel" className="border-t border-line/70">
          {/* Categoría y liga */}
          <div className="flex flex-wrap items-center gap-2 px-3 pt-3 sm:px-4">
            <div className="flex rounded-lg border border-line bg-base/50 p-0.5" role="tablist" aria-label="Categoría">
              {SPORT_ORDER.map((value) => {
                const active = category === value
                const locked = sport !== 'todos' && sport !== value
                return (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={locked}
                    title={locked ? 'Cambia el filtro de deporte de la cabecera para ver esta categoría' : undefined}
                    onClick={() => setChosenSport(value)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-semibold transition focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35 ${
                      active ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <SportIcon sport={value} className={`h-4 w-4 transition-opacity ${active ? 'opacity-100' : 'opacity-75'}`} />
                    {SPORTS_META[value].label}
                  </button>
                )
              })}
            </div>

            <label className="relative min-w-0 flex-1 basis-48 sm:max-w-64">
              <span className="sr-only">Liga o torneo</span>
              <select
                value={leagueKey}
                onChange={(event) => {
                  setLeagueKey(event.target.value)
                  setVisibleRows(ROWS_PER_PAGE)
                }}
                className="h-9 w-full appearance-none rounded-lg border border-line bg-base/50 pr-8 pl-2.5 text-[12px] text-slate-200 outline-none focus:border-acid/50 focus:ring-2 focus:ring-acid/20"
              >
                <option value="all">Todas las ligas</option>
                {leagueGroups.map(([group, options]) => (
                  <optgroup key={group} label={group}>
                    {options.map((league) => (
                      <option key={league.key} value={league.key}>
                        {league.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            </label>
          </div>

          {/* Semana y días */}
          <div className="mt-2.5 flex items-center gap-1.5 px-3 sm:px-4">
            <button
              type="button"
              onClick={() => moveWeek(-1)}
              aria-label="Semana anterior"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line text-slate-400 hover:text-white"
            >
              <ChevronDownIcon className="h-3.5 w-3.5 rotate-90" />
            </button>
            <div className="no-scrollbar flex min-w-0 flex-1 gap-1 overflow-x-auto">
              <button
                type="button"
                onClick={() => setDay('week')}
                aria-pressed={day === 'week'}
                className={`h-8 shrink-0 rounded-lg border px-2.5 text-[11.5px] font-semibold transition ${
                  day === 'week'
                    ? 'border-acid/40 bg-acid/10 text-acid'
                    : 'border-line text-slate-400 hover:text-white'
                }`}
              >
                Semana
              </button>
              {days.map((key) => {
                const count = dayCounts.get(key) ?? 0
                const active = day === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setDay(key)
                      onDayChange?.(key)
                      setVisibleRows(ROWS_PER_PAGE)
                    }}
                    aria-pressed={active}
                    title={formatLongDay(key)}
                    className={`flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11.5px] capitalize transition ${
                      active
                        ? 'border-acid/40 bg-acid/10 font-semibold text-acid'
                        : key === todayKey
                          ? 'border-white/20 text-white'
                          : 'border-line text-slate-400 hover:text-white'
                    }`}
                  >
                    {key === todayKey ? 'Hoy' : formatDayChip(key)}
                    {count > 0 ? (
                      <span className="font-mono text-[10px] text-slate-500">{count}</span>
                    ) : null}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={() => moveWeek(1)}
              aria-label="Semana siguiente"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line text-slate-400 hover:text-white"
            >
              <ChevronDownIcon className="h-3.5 w-3.5 -rotate-90" />
            </button>
          </div>
          {weekStart !== weekStartKey(todayKey) ? (
            <button
              type="button"
              onClick={goToday}
              className="mt-1.5 ml-3 text-[11px] font-semibold text-acid hover:underline sm:ml-4"
            >
              Volver a hoy
            </button>
          ) : null}
          {day !== 'week' && onShowDayParleys ? (
            <button
              type="button"
              onClick={onShowDayParleys}
              className="mt-1.5 ml-3 text-[11px] font-semibold text-acid hover:underline sm:ml-4"
            >
              Ver parleys de {day === todayKey ? 'hoy' : formatDayChip(day).replace(/^./, (letter) => letter.toUpperCase())} ↓
            </button>
          ) : null}

          {/* Estado */}
          <div className="no-scrollbar mt-2.5 flex gap-1 overflow-x-auto border-b border-line/70 px-3 sm:px-4" role="tablist" aria-label="Estado del partido">
            {STATUS_TABS.map((status) => {
              const active = tab === status.id
              return (
                <button
                  key={status.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(status.id)}
                  className={`-mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-2 text-[12px] font-semibold transition ${
                    active ? 'border-acid text-white' : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  {status.id === 'live' && tabCounts.live > 0 ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
                  ) : null}
                  {status.label}
                  <span className="font-mono text-[10.5px] text-slate-500">{tabCounts[status.id]}</span>
                </button>
              )
            })}
          </div>

          {onTogglePick && onClearPicks && onBuildPicked ? (
            <MatchPickBar
              className="mx-3 mt-2.5 sm:mx-4"
              count={pickedCount}
              hiddenByFilter={pickedHidden}
              building={buildingPicked}
              onClear={onClearPicks}
              onBuild={onBuildPicked}
            />
          ) : null}
          {pendingSwap && !detailMatch ? swapAlert : null}

          {showSouthAmerica ? <SouthAmericaPanel leagues={southAmericaWindow} /> : null}

          {/* Marcador */}
          <div className="mt-2">
            {!current ? (
              <p className="px-4 py-8 text-center text-[12px] text-slate-400">Cargando agenda…</p>
            ) : visible.length === 0 ? (
              <p className="px-4 py-8 text-center text-[12px] text-slate-400">
                {current.loading
                  ? 'Buscando partidos…'
                  : leagueMatches.length === 0 && leagueKey === 'all'
                    ? `Ningún feed entregó partidos de ${SPORTS_META[category].label.toLowerCase()} esta semana. No se muestran partidos de ejemplo.`
                    : tab === 'live'
                    ? 'No hay partidos en directo en este momento.'
                    : selectedLeague?.group === 'Sudamérica'
                      ? `${selectedLeague.name} no tiene partidos programados ${
                          day === 'week' ? 'esta semana' : 'este día'
                        } en ESPN (receso o fuera de fecha). No es un filtro ocultándolos.`
                      : 'No hay partidos para este filtro.'}
              </p>
            ) : (
              sections.map(([dayKey, byLeague]) => (
                <div key={dayKey}>
                  {day === 'week' ? (
                    <p className="border-t border-line/60 px-3 pt-3 pb-1 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase first:border-t-0 sm:px-4">
                      {formatLongDay(dayKey)}
                    </p>
                  ) : null}
                  {[...byLeague.entries()].map(([key, matches]) => {
                    const accordionKey = `${dayKey}-${key}`
                    const tier = competitionTier(matchPriorityLeg(matches[0]))
                    // Abiertas por defecto: ligas principales, o si hay pocas ligas ese día.
                    const open = leagueOpen[accordionKey] ?? (tier <= 1 || byLeague.size <= 3 || leagueKey !== 'all')
                    return (
                    <div key={accordionKey} className="border-t border-line/60">
                      <LeagueHeader
                        name={matches[0].leagueName}
                        badge={matches.find((match) => match.leagueBadge)?.leagueBadge ?? null}
                        sport={category}
                        count={matches.length}
                        live={matches.filter((match) => match.status === 'live').length}
                        open={open}
                        priority={tier === 0}
                        onToggle={() => setLeagueOpen((current) => ({ ...current, [accordionKey]: !open }))}
                      />
                      {open ? (
                      <ul>
                        {matches.map((match) => (
                          <MatchRow
                            key={match.id}
                            match={match}
                            selections={selections}
                            ticketIds={ticketIds}
                            onPick={pick}
                            onOpen={setDetailMatch}
                            picked={pickedKeys?.has(matchKeyOf(match)) ?? false}
                            onTogglePick={onTogglePick ? (item) => onTogglePick(refFromCenterMatch(item)) : undefined}
                          />
                        ))}
                      </ul>
                      ) : null}
                    </div>
                    )
                  })}
                </div>
              ))
            )}
            {visible.length > shown.length ? (
              <button
                type="button"
                onClick={() => setVisibleRows((value) => value + ROWS_PER_PAGE)}
                className="w-full border-t border-line/60 py-2.5 text-[12px] font-semibold text-slate-300 hover:bg-white/[0.03] hover:text-white"
              >
                Ver {Math.min(ROWS_PER_PAGE, visible.length - shown.length)} partidos más
              </button>
            ) : null}
          </div>

          {/* Pie: fuentes y parley */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line/70 px-3 py-2.5 sm:px-4">
            {current ? (
              <details className="min-w-0 flex-1 text-[11px] text-slate-400">
                <summary className="cursor-pointer list-none">
                  <span className="inline-flex items-center gap-1.5">
                    {current.loading ? (
                      <RefreshIcon className="h-3 w-3 animate-spin text-slate-500" />
                    ) : null}
                    Actualizado {clockFormatter.format(current.updatedAt)}
                    {hasLive ? ' · en vivo cada 30 s' : ''} · Fuentes: ESPN ·{' '}
                    {current.hasOddsKey ? 'The Odds API' : 'sin The Odds API'}
                    {apiSportsLive ? ' · API-Sports' : ''} · TheSportsDB
                    {current.requestsRemaining !== null
                      ? ` · ${current.requestsRemaining} créditos restantes`
                      : ''}
                    {current.feeds.some((feed) => feed.state === 'error') ? (
                      <span className="text-rose-300">· hay feeds sin respuesta</span>
                    ) : null}
                  </span>
                </summary>
                <ul className="mt-1.5 space-y-1">
                  <li className="text-slate-500">
                    Estado: En vivo solo si ya pasó la hora de inicio y no ha terminado ·
                    Pendiente = aún no empieza (con su hora) · Finalizado = terminado. Fuente:
                    ESPN = marcador gratis (cada 30 s con partidos en juego) · Marcador API =
                    The Odds API en ligas sin ESPN · Agenda = solo horario · Resultados =
                    TheSportsDB · Respaldo = datos simulados sin fecha. Las cuotas se
                    refrescan aparte (cada 30 min) para cuidar los créditos.
                  </li>
                  {current.feeds.map((feed) => (
                    <li key={feed.id} className="flex items-start gap-1.5">
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${FEED_DOT[feed.state]}`} aria-hidden="true" />
                      <span>
                        <span className="text-slate-300">{feed.label}:</span> {feed.message}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {sportCount > 0 ? (
              <button
                type="button"
                onClick={onOpenBuilder}
                className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg border border-acid/35 bg-acid/10 px-3 text-[11.5px] font-semibold text-acid hover:bg-acid/15"
              >
                Ver parley ({sportCount}) →
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {detailMatch ? (
        <MatchDetail
          match={refFromCenterMatch(detailMatch)}
          selections={selections}
          ticketIds={ticketIds}
          onPick={pick}
          onClose={closeDetail}
          notice={pendingSwap ? <div className="-mx-3 -mt-3 mb-3 sm:-mx-4">{swapAlert}</div> : null}
          onOpenTicket={() => {
            setDetailMatch(null)
            onOpenBuilder()
          }}
        />
      ) : null}
    </section>
  )
}
