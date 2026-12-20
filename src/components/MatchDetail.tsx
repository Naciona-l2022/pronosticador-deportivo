import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  legsForRef,
  loadMatchDetail,
  type FormGame,
  type Lineup,
  type MatchDetail as MatchDetailData,
  type MatchRef,
  type RealQuote,
} from '../services/matchDetailService'
import type { Market, ParleyLeg } from '../types'
import { formatOdds, normalizeText } from '../utils/format'
import { buildFreeLeg, ESTIMATED_ODDS, freeLines, type FreeMarketEvent } from '../utils/freeMarket'
import { findQuote, marketInputFor, realQuotesFor, resolveOption, type ResolvedOption } from '../utils/matchMarkets'
import {
  buildPrediction,
  MODEL_SOURCE_TEXT,
  OPTION_TAG_LABEL,
  type MarketCard,
  type MarketGroup,
  type MarketOption,
  type MatchPrediction,
  type OptionTag,
} from '../utils/matchModel'
import { MARKET_LABELS, SPORTS_META } from '../utils/parley'
import { formatLongDay, formatLocalTime, bogotaDateKey, formatRelativeKickoff } from '../utils/week'
import { CheckIcon, ChevronDownIcon, PlusIcon, SportIcon, XIcon } from './icons'
import { CompetitionBadge, TeamCrest } from './TeamCrest'
import { ResearchPanel } from './ResearchSummary'
import { loadResearch } from '../services/researchService'
import { withResearch } from '../utils/autoParley'
import { pickBestOption, type MatchResearch } from '../utils/matchResearch'

type DetailTab = 'resumen' | 'predicciones' | 'cuotas' | 'alineaciones'

const TABS: { id: DetailTab; label: string }[] = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'predicciones', label: 'Predicciones' },
  { id: 'cuotas', label: 'Cuotas' },
  { id: 'alineaciones', label: 'Alineaciones' },
]

const TAG_CLASS: Record<OptionTag, string> = {
  segura: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  segunda: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  arriesgada: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
}

const FORM_CLASS: Record<FormGame['result'], string> = {
  G: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
  E: 'bg-slate-500/20 text-slate-300 border-slate-400/30',
  P: 'bg-rose-500/20 text-rose-300 border-rose-400/30',
}

export interface MatchDetailProps {
  match: MatchRef
  /** Selecciones con cuota real de la app (para enlazarlas con la ficha). */
  selections: ParleyLeg[]
  ticketIds: ReadonlySet<string>
  /** Agrega (o quita, si ya está) una selección del ticket. */
  onPick: (leg: ParleyLeg) => void
  onClose: () => void
  /** Aviso a mostrar arriba (p. ej. confirmar cambio de deporte). */
  notice?: ReactNode
  /** Botón del pie para ir al ticket. */
  onOpenTicket?: () => void
}

/** "lunes, 14 de diciembre" → "Lunes, 14 de diciembre" (solo la primera letra). */
function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function pct(value: number): string {
  return `${(Math.max(0, value) * 100).toFixed(value < 0.1 ? 1 : 0)}%`
}

/* ------------------------------------------------------------------ */
/* Piezas                                                              */
/* ------------------------------------------------------------------ */

function ProbabilityBar({
  match,
  outcome,
}: {
  match: MatchRef
  outcome: MatchPrediction['outcome']
}) {
  const parts = [
    { key: 'home', label: match.home, value: outcome.home, bar: 'bg-acid', text: 'text-acid' },
    ...(outcome.draw !== null
      ? [{ key: 'draw', label: 'Empate', value: outcome.draw, bar: 'bg-slate-500', text: 'text-slate-300' }]
      : []),
    { key: 'away', label: match.away, value: outcome.away, bar: 'bg-gold', text: 'text-gold' },
  ]
  return (
    <div>
      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.05]"
        role="img"
        aria-label={parts.map((part) => `${part.label} ${pct(part.value)}`).join(', ')}
      >
        {parts.map((part) => (
          <span key={part.key} className={`${part.bar} h-full first:rounded-l-full last:rounded-r-full`} style={{ width: `${part.value * 100}%` }} />
        ))}
      </div>
      <div className={`mt-2 grid gap-2 ${parts.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {parts.map((part, index) => (
          <div
            key={part.key}
            className={`min-w-0 ${index === parts.length - 1 ? 'text-right' : index === 0 ? 'text-left' : 'text-center'}`}
          >
            <span className={`block font-mono text-[15px] font-bold tabular-nums ${part.text}`}>{pct(part.value)}</span>
            <span className="block truncate text-[10.5px] text-slate-400">
              {part.key === 'draw' ? 'Empate' : part.key === 'home' ? 'Local' : 'Visitante'}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function OddsChip({ resolved }: { resolved: ResolvedOption }) {
  if (resolved.real) {
    return (
      <span
        className="inline-flex shrink-0 flex-col items-end leading-none"
        title={`Cuota real de ${resolved.provider}: puede cambiar en la casa de apuestas`}
      >
        <span className="font-mono text-[12.5px] font-semibold text-emerald-300 tabular-nums">{formatOdds(resolved.leg.odds)}</span>
        <span className="mt-0.5 text-[9px] font-semibold tracking-wide text-emerald-400/80 uppercase">Real</span>
      </span>
    )
  }
  return (
    <span
      className="inline-flex shrink-0 flex-col items-end leading-none"
      title="Cuota estimada por el modelo (no de la API): la puedes editar en el ticket"
    >
      <span className="font-mono text-[12.5px] font-semibold text-amber-200 tabular-nums">{formatOdds(resolved.leg.odds)}</span>
      <span className="mt-0.5 text-[9px] font-semibold tracking-wide text-amber-300/80 uppercase">Estimada</span>
    </span>
  )
}

function AddButton({
  selected,
  disabled,
  onClick,
  label,
}: {
  selected: boolean
  disabled?: boolean
  onClick: () => void
  label: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      aria-label={selected ? `Quitar ${label} del parley` : `Agregar ${label} al parley`}
      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-acid/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
        selected
          ? 'border-acid/40 bg-acid/15 text-acid'
          : 'border-line bg-white/[0.02] text-slate-200 hover:border-acid/40 hover:text-white'
      }`}
    >
      {selected ? <CheckIcon className="h-3 w-3" /> : <PlusIcon className="h-3 w-3" />}
      <span className="sm:hidden">{selected ? 'En parley' : 'Parley'}</span>
      <span className="hidden sm:inline">{selected ? 'En el parley' : 'Agregar al parley'}</span>
    </button>
  )
}

function OptionRow({
  option,
  resolved,
  selected,
  canBet,
  onPick,
}: {
  option: MarketOption
  resolved: ResolvedOption
  selected: boolean
  canBet: boolean
  onPick: (leg: ParleyLeg) => void
}) {
  return (
    <li className="flex items-center gap-2.5 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[12.5px] font-medium text-slate-100">{option.label}</span>
          {option.tag ? (
            <span className={`shrink-0 rounded-full border px-1.5 py-px text-[9.5px] font-semibold whitespace-nowrap ${TAG_CLASS[option.tag]}`}>
              {OPTION_TAG_LABEL[option.tag]}
            </span>
          ) : null}
        </div>
        <div className="mt-1 flex items-center gap-2">
          <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/[0.05]">
            <span
              className={`block h-full rounded-full ${
                option.tag === 'segura' ? 'bg-emerald-400/80' : option.tag === 'arriesgada' ? 'bg-rose-400/70' : 'bg-acid/70'
              }`}
              style={{ width: `${Math.min(100, option.probability * 100)}%` }}
            />
          </div>
          <span className="w-11 shrink-0 text-right font-mono text-[11px] text-slate-300 tabular-nums">{pct(option.probability)}</span>
        </div>
      </div>
      <OddsChip resolved={resolved} />
      <AddButton
        selected={selected}
        disabled={!canBet}
        onClick={() => onPick(resolved.leg)}
        label={`${option.label} (${option.market})`}
      />
    </li>
  )
}

function MarketAccordion({
  card,
  defaultOpen,
  resolve,
  ticketIds,
  canBet,
  onPick,
}: {
  card: MarketCard
  defaultOpen: boolean
  resolve: (option: MarketOption) => ResolvedOption
  ticketIds: ReadonlySet<string>
  canBet: boolean
  onPick: (leg: ParleyLeg) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const best = card.options.find((option) => option.tag === 'segura')
  const resolved = card.options.map((option) => ({ option, resolved: resolve(option) }))
  const inTicket = resolved.filter((item) => ticketIds.has(item.resolved.leg.id)).length
  const realCount = resolved.filter((item) => item.resolved.real).length
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.02]">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition hover:bg-white/[0.03] focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
            {card.title}
            {inTicket > 0 ? (
              <span className="rounded-full border border-acid/30 bg-acid/10 px-1.5 text-[9.5px] font-semibold text-acid">{inTicket} en el parley</span>
            ) : null}
          </span>
          {best ? (
            <span className="mt-0.5 block truncate text-[10.5px] text-slate-400">
              Más segura: <span className="text-slate-200">{best.label}</span> · {pct(best.probability)}
              {realCount > 0 ? ` · ${realCount} con cuota real` : ''}
            </span>
          ) : null}
        </span>
        <ChevronDownIcon className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open ? (
        <div className="border-t border-white/[0.06] px-3">
          {card.note ? <p className="pt-2 text-[10.5px] text-slate-500">{card.note}</p> : null}
          <ul className="divide-y divide-white/[0.05]">
            {resolved.map(({ option, resolved: item }) => (
              <OptionRow
                key={option.key}
                option={option}
                resolved={item}
                selected={ticketIds.has(item.leg.id)}
                canBet={canBet}
                onPick={onPick}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function GroupSection({
  group,
  resolve,
  ticketIds,
  canBet,
  onPick,
}: {
  group: MarketGroup
  resolve: (option: MarketOption) => ResolvedOption
  ticketIds: ReadonlySet<string>
  canBet: boolean
  onPick: (leg: ParleyLeg) => void
}) {
  return (
    <section aria-label={group.title} className="mt-4">
      <h3 className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">{group.title}</h3>
      <div className="space-y-2">
        {group.cards.map((card, index) => (
          <MarketAccordion
            key={card.id}
            card={card}
            defaultOpen={index === 0}
            resolve={resolve}
            ticketIds={ticketIds}
            canBet={canBet}
            onPick={onPick}
          />
        ))}
      </div>
    </section>
  )
}

/** Tiro al Arco de Jugador y Atajadas del Arquero: cuota real si existe; si no, editable. */
function PlayerMarketCard({
  market,
  match,
  lineups,
  realLegs,
  ticketIds,
  canBet,
  onPick,
}: {
  market: Extract<Market, 'Tiro al Arco de Jugador' | 'Atajadas del Arquero'>
  match: MatchRef
  lineups: MatchDetailData['lineups'] | null
  realLegs: ParleyLeg[]
  ticketIds: ReadonlySet<string>
  canBet: boolean
  onPick: (leg: ParleyLeg) => void
}) {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<'home' | 'away'>('home')
  const lines = freeLines(market, target)
  const [line, setLine] = useState(lines[0])
  const [player, setPlayer] = useState('')
  const estimate = ESTIMATED_ODDS[market]?.[line] ?? 0
  const [oddsDraft, setOddsDraft] = useState<{ line: string; value: string } | null>(null)
  const oddsText = oddsDraft && oddsDraft.line === line ? oddsDraft.value : estimate ? estimate.toFixed(2) : ''
  const oddsValue = Number(oddsText.replace(',', '.'))
  const team = target === 'home' ? match.home : match.away
  const lineup = lineups?.[target] ?? null
  const keeper = lineup?.starters.find((item) => item.position === 'G' || /^(g|gk|po|por)$/i.test(item.position ?? ''))
  const shooters = (lineup?.starters ?? []).filter((item) => item !== keeper)
  const listId = `jugadores-${normalizeText(match.key).replace(/[^a-z0-9]+/g, '-')}-${target}`
  const needsName = market === 'Tiro al Arco de Jugador'

  const event: FreeMarketEvent = {
    key: match.key,
    sport: match.sport,
    event: `${match.home} vs ${match.away}`,
    home: match.home,
    away: match.away,
    template: {
      id: `ficha-${match.key}`,
      sport: match.sport,
      competition: match.leagueName,
      event: `${match.home} vs ${match.away}`,
      market: 'Gana',
      line: 'ML',
      selection: match.home,
      odds: 0,
      investigacion: null,
      inicio: match.start,
      ...(match.leagueKey ? { ligaKey: match.leagueKey } : {}),
      escudos: {
        ...(match.homeBadge ? { local: match.homeBadge } : {}),
        ...(match.awayBadge ? { visitante: match.awayBadge } : {}),
      },
      esDatoReal: false,
      fuenteDato: 'Cuota manual',
    },
  }
  const base = buildFreeLeg(event, { market, target, line, player: needsName ? player : undefined }, realLegs)
  const leg: ParleyLeg = base.esDatoReal
    ? base
    : {
        ...base,
        odds: Number.isFinite(oddsValue) && oddsValue > 1 ? Math.round(oddsValue * 100) / 100 : 0,
        ...(market === 'Atajadas del Arquero' && keeper ? { note: `Arquero titular según ESPN: ${keeper.name}` } : {}),
        ...(estimate && Math.abs(oddsValue - estimate) < 0.005
          ? { cuotaEstimada: true, fuenteDato: 'Cuota estimada' as const }
          : { cuotaEstimada: undefined, fuenteDato: 'Cuota manual' as const }),
      }
  const ready = canBet && (!needsName || player.trim().length > 1) && leg.odds > 1
  const selected = ticketIds.has(leg.id)

  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.02]">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition hover:bg-white/[0.03] focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-semibold text-white">{market}</span>
          <span className="mt-0.5 block truncate text-[10.5px] text-slate-400">
            {base.esDatoReal ? 'Cuota real disponible' : 'Sin cuota de la API: cuota estimada · editable'}
          </span>
        </span>
        <ChevronDownIcon className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open ? (
        <div className="space-y-2.5 border-t border-white/[0.06] p-3">
          <div className="flex rounded-lg border border-line bg-base/50 p-0.5" role="group" aria-label="Equipo">
            {(['home', 'away'] as const).map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={target === side}
                onClick={() => {
                  setTarget(side)
                  setLine(freeLines(market, side)[0])
                }}
                className={`flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[11.5px] font-semibold transition ${
                  target === side ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <TeamCrest name={side === 'home' ? match.home : match.away} sport={match.sport} src={side === 'home' ? match.homeBadge : match.awayBadge} size="xs" />
                <span className="truncate">{side === 'home' ? match.home : match.away}</span>
              </button>
            ))}
          </div>
          {needsName ? (
            <label className="block">
              <span className="text-[10.5px] text-slate-400">Jugador {shooters.length > 0 ? '(titulares según ESPN o escribe otro)' : '(escríbelo; no se inventan nombres)'}</span>
              <input
                value={player}
                onChange={(event) => setPlayer(event.target.value)}
                list={shooters.length > 0 ? listId : undefined}
                placeholder={`Jugador de ${team}`}
                className="mt-1 h-9 w-full rounded-lg border border-line bg-base/50 px-2.5 text-[12px] text-slate-100 outline-none focus:border-acid/50 focus:ring-2 focus:ring-acid/20"
              />
              {shooters.length > 0 ? (
                <datalist id={listId}>
                  {shooters.map((item) => (
                    <option key={item.name} value={item.name} />
                  ))}
                </datalist>
              ) : null}
            </label>
          ) : (
            <p className="text-[11px] text-slate-300">
              Arquero de {team}
              {keeper ? <span className="text-slate-400"> · titular según ESPN: {keeper.name}</span> : <span className="text-slate-500"> · alineación aún no publicada</span>}
            </p>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
            <label className="block min-w-0">
              <span className="text-[10.5px] text-slate-400">Línea</span>
              <select
                value={line}
                onChange={(event) => setLine(event.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-line bg-base/50 px-2 text-[12px] text-slate-100 outline-none focus:border-acid/50"
              >
                {lines.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[10.5px] text-slate-400">{base.esDatoReal ? 'Cuota real' : 'Cuota · editable'}</span>
              <input
                value={base.esDatoReal ? base.odds.toFixed(2) : oddsText}
                readOnly={base.esDatoReal}
                inputMode="decimal"
                onChange={(event) => setOddsDraft({ line, value: event.target.value })}
                aria-label={`Cuota de ${market} (${base.esDatoReal ? 'real' : 'editable'})`}
                className={`mt-1 h-9 w-full rounded-lg border bg-base/50 px-2 text-right font-mono text-[12px] outline-none focus:ring-2 focus:ring-acid/20 ${
                  base.esDatoReal ? 'border-emerald-400/30 text-emerald-200' : 'border-amber-400/30 text-amber-100 focus:border-amber-300/60'
                }`}
              />
            </label>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500">
              {base.esDatoReal ? 'Cuota real de la API.' : leg.cuotaEstimada ? 'Cuota estimada · editable (referencia, no de la API).' : 'Cuota escrita por ti.'}
            </span>
            <AddButton selected={selected} disabled={!ready && !selected} onClick={() => onPick(leg)} label={market} />
          </div>
        </div>
      ) : null}
    </div>
  )
}

function FormStrip({ games }: { games: FormGame[] }) {
  if (games.length === 0) return <span className="text-[11px] text-slate-500">Sin datos</span>
  return (
    <span className="flex gap-1">
      {games.map((game, index) => (
        <span
          key={`${game.date}-${index}`}
          title={`${game.home ? 'vs' : '@'} ${game.opponent} · ${game.score}`}
          className={`grid h-6 w-6 place-items-center rounded-md border text-[10.5px] font-bold ${FORM_CLASS[game.result]}`}
        >
          {game.result}
        </span>
      ))}
    </span>
  )
}

function LineupColumn({ name, badge, match, lineup }: { name: string; badge: string | null; match: MatchRef; lineup: Lineup | null }) {
  const [showBench, setShowBench] = useState(false)
  return (
    <div className="min-w-0 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
      <div className="flex items-center gap-2">
        <TeamCrest name={name} sport={match.sport} src={badge} size="md" />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-white">{name}</span>
        {lineup?.formation ? (
          <span className="rounded-md border border-line px-1.5 py-px font-mono text-[10.5px] text-slate-300">{lineup.formation}</span>
        ) : null}
      </div>
      {!lineup || lineup.starters.length === 0 ? (
        <p className="mt-2 text-[11px] text-slate-500">Alineación aún no publicada.</p>
      ) : (
        <>
          <ol className="mt-2 space-y-1">
            {lineup.starters.map((item) => (
              <li key={`${item.name}-${item.jersey}`} className="flex items-center gap-2 text-[11.5px]">
                <span className="w-6 shrink-0 text-right font-mono text-slate-500">{item.jersey ?? '–'}</span>
                <span className="min-w-0 flex-1 truncate text-slate-200">{item.name}</span>
                {item.position ? <span className="shrink-0 text-[10px] text-slate-500">{item.position}</span> : null}
              </li>
            ))}
          </ol>
          {lineup.bench.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowBench((value) => !value)}
              aria-expanded={showBench}
              className="mt-2 text-[11px] font-semibold text-acid hover:underline"
            >
              {showBench ? 'Ocultar suplentes' : `Ver suplentes (${lineup.bench.length})`}
            </button>
          ) : null}
          {showBench ? (
            <ul className="mt-1 space-y-1">
              {lineup.bench.map((item) => (
                <li key={`${item.name}-${item.jersey}`} className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="w-6 shrink-0 text-right font-mono text-slate-600">{item.jersey ?? '–'}</span>
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  {item.position ? <span className="shrink-0 text-[10px] text-slate-600">{item.position}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  )
}

function QuoteRow({
  label,
  quote,
  open,
  resolved,
  selected,
  canBet,
  onPick,
}: {
  label: string
  quote: RealQuote
  open?: number | null
  resolved: ResolvedOption
  selected: boolean
  canBet: boolean
  onPick: (leg: ParleyLeg) => void
}) {
  const moved = open && Math.abs(open - quote.odds) >= 0.01 ? open : null
  return (
    <li className="flex items-center gap-2.5 py-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] text-slate-100">{label}</span>
        <span className="block truncate text-[10.5px] text-slate-500">
          {quote.provider}
          {moved ? ` · apertura ${formatOdds(moved)} → ${quote.odds < moved ? 'baja' : 'sube'}` : ''}
          {quote.leg?.consenso ? ` · ${quote.leg.consenso.casas} casas` : ''}
        </span>
      </span>
      <span className="font-mono text-[13px] font-semibold text-emerald-300 tabular-nums">{formatOdds(quote.odds)}</span>
      <AddButton selected={selected} disabled={!canBet} onClick={() => onPick(resolved.leg)} label={label} />
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* Ficha                                                               */
/* ------------------------------------------------------------------ */

export function MatchDetail({ match, selections, ticketIds, onPick, onClose, notice, onOpenTicket }: MatchDetailProps) {
  const [detailState, setDetailState] = useState<{ key: string; detail: MatchDetailData | null }>({ key: '', detail: null })
  const detail = detailState.key === match.key ? detailState.detail : null
  const loading = detailState.key !== match.key
  const live = detail?.live ?? null
  const status = live?.status ?? match.status
  const homeScore = live?.homeScore ?? match.homeScore
  const awayScore = live?.awayScore ?? match.awayScore
  // Hora fijada al abrir la ficha (la ficha es de corta duración).
  const [openedAt] = useState(() => Date.now())
  const started = status === 'live' || status === 'finished' || Date.parse(match.start) <= openedAt
  const canBet = !started && status !== 'postponed'
  const [tab, setTab] = useState<DetailTab>(canBet ? 'predicciones' : 'resumen')
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let active = true
    void loadMatchDetail(match).then((result) => {
      if (active) setDetailState({ key: match.key, detail: result })
    })
    return () => {
      active = false
    }
  }, [match])

  // Cerrar con Escape, foco inicial y sin desplazar la página de fondo.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus({ preventScroll: true })
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [onClose])

  // Investigación previa (forma, goles, tabla, H2H) en cuanto llega la ficha de ESPN.
  const [researchState, setResearchState] = useState<{ key: string; research: MatchResearch | null }>({ key: '', research: null })
  const research = researchState.key === match.key ? researchState.research : null
  const researchLoading = !loading && researchState.key !== match.key && match.sport !== 'tenis'
  useEffect(() => {
    if (loading || match.sport === 'tenis') return
    let active = true
    void loadResearch(match, { detail, selections }).then((result) => {
      if (active) setResearchState({ key: match.key, research: result })
    })
    return () => {
      active = false
    }
  }, [match, detail, loading, selections])

  const realLegs = useMemo(() => legsForRef(match, selections), [match, selections])
  const input = useMemo(() => marketInputFor(match, detail, realLegs, research), [match, detail, realLegs, research])
  const inputKey = JSON.stringify(input)
  // El ajuste del modelo solo se recalcula si cambian los datos de mercado.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const prediction = useMemo(() => buildPrediction(input, match.home, match.away), [inputKey, match.home, match.away])
  const quotes = useMemo(() => realQuotesFor(match, detail, realLegs), [match, detail, realLegs])
  // Cada selección de la ficha lleva su investigación (se guarda con el parley).
  const resolve = (option: MarketOption): ResolvedOption => {
    const resolved = resolveOption(match, option, quotes)
    return { ...resolved, leg: withResearch(resolved.leg, option.probability, research) }
  }
  // Pick con más respaldo (Gana, Doble oportunidad, Ambos Marcan, Más/Menos 1.5 y 2.5).
  const bestPick = useMemo(() => {
    if (!research) return null
    const cards = prediction.groups.flatMap((group) => group.cards)
    const options = ['ganador', 'doble', 'ambos', 'goles-1.5', 'goles-2.5']
      .flatMap((id) => cards.find((card) => card.id === id)?.options ?? [])
      .map((option) => {
        const resolved = resolveOption(match, option, quotes)
        return { leg: withResearch(resolved.leg, option.probability, research), probability: option.probability }
      })
    return pickBestOption(options, research)?.leg ?? null
  }, [research, prediction, match, quotes])
  const ticketCount = ticketIds.size

  // Las opciones más probables (sin marcador exacto ni descanso/final).
  const highlights = useMemo(() => {
    const options = prediction.groups
      .flatMap((group) => group.cards.filter((card) => !/exacto|descanso/.test(card.id)))
      .map((card) => card.options.find((option) => option.tag === 'segura'))
      .filter((option): option is MarketOption => {
        // Útiles para un parley: ni triviales (cuota ~1.05) ni improbables.
        const probability = option?.probability ?? 0
        return probability >= 0.45 && probability <= 0.85
      })
    const seen = new Set<string>()
    return options
      .sort((a, b) => b.probability - a.probability)
      .filter((option) => {
        const key = `${option.market}|${option.line}|${option.selection}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .slice(0, 3)
  }, [prediction])

  const kickoffDay = bogotaDateKey(Date.parse(match.start))
  const showScore = (status === 'live' || status === 'finished') && homeScore !== null && awayScore !== null
  const espnOdds = detail?.odds ?? null
  const hasLineups = Boolean(detail?.lineups.home?.starters.length || detail?.lineups.away?.starters.length)
  const injuries = detail ? detail.injuries.home.length + detail.injuries.away.length : 0

  function quoteRow(label: string, option: Pick<MarketOption, 'market' | 'line' | 'selection'>, open?: number | null) {
    const full: MarketOption = { key: `${option.market}-${option.line}-${option.selection}`, label, probability: 0, ...option }
    // Solo DraftKings (ESPN) aquí: las patas de la app van en su propia lista.
    const espnOnly = quotes.filter((item) => item.provider === 'DraftKings (ESPN)')
    const quote = findQuote(full, espnOnly)
    if (!quote) return null
    const resolved = resolveOption(match, full, espnOnly)
    return (
      <QuoteRow
        key={full.key}
        label={label}
        quote={quote}
        open={open}
        resolved={resolved}
        selected={ticketIds.has(resolved.leg.id)}
        canBet={canBet}
        onPick={onPick}
      />
    )
  }

  const signed = (value: number) => (value > 0 ? `+${value}` : String(value))
  const espnRows = espnOdds
    ? [
        espnOdds.moneyline ? quoteRow(match.home, { market: 'Gana', line: 'ML', selection: match.home }, espnOdds.openMoneyline?.home) : null,
        espnOdds.moneyline?.draw ? quoteRow('Empate', { market: 'Gana', line: 'ML', selection: 'Empate' }, espnOdds.openMoneyline?.draw) : null,
        espnOdds.moneyline ? quoteRow(match.away, { market: 'Gana', line: 'ML', selection: match.away }, espnOdds.openMoneyline?.away) : null,
        espnOdds.total
          ? quoteRow(`Más de ${espnOdds.total.line}`, {
              market: match.sport === 'baloncesto' ? 'Puntos totales' : 'Goles',
              line: `Más de ${espnOdds.total.line}`,
              selection: 'Total del partido',
            })
          : null,
        espnOdds.total
          ? quoteRow(`Menos de ${espnOdds.total.line}`, {
              market: match.sport === 'baloncesto' ? 'Puntos totales' : 'Goles',
              line: `Menos de ${espnOdds.total.line}`,
              selection: 'Total del partido',
            })
          : null,
        espnOdds.spread && match.sport === 'baloncesto'
          ? quoteRow(`${match.home} ${signed(espnOdds.spread.homeLine)}`, { market: 'Hándicap', line: signed(espnOdds.spread.homeLine), selection: match.home })
          : null,
        espnOdds.spread && match.sport === 'baloncesto'
          ? quoteRow(`${match.away} ${signed(-espnOdds.spread.homeLine)}`, { market: 'Hándicap', line: signed(-espnOdds.spread.homeLine), selection: match.away })
          : null,
      ].filter(Boolean)
    : []

  // Portal al <body>: la ficha cubre la pantalla aunque se abra dentro de una tarjeta.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:px-3 sm:py-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="ficha-partido-titulo"
        className="flex h-[100dvh] w-full max-w-2xl min-w-0 flex-col overflow-hidden border card-premium shadow-2xl sm:h-auto sm:max-h-[92vh] sm:rounded-2xl"
      >
        {/* Cabecera */}
        <header className="shrink-0 border-b border-line/70 px-3.5 pt-3 pb-3 sm:px-5">
          <div className="flex items-center gap-2">
            {match.sport === 'tenis' ? <SportIcon sport="tenis" className="h-4 w-4" /> : <CompetitionBadge competition={match.leagueName} />}
            <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-slate-300">
              {match.leagueName} · {SPORTS_META[match.sport].label}
            </span>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Cerrar ficha del partido"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line text-slate-300 hover:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
          <h2 id="ficha-partido-titulo" className="sr-only">
            {match.home} vs {match.away}
          </h2>
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
              <TeamCrest name={match.home} sport={match.sport} src={match.homeBadge} size="xl" />
              <span className="line-clamp-2 text-[12.5px] leading-tight font-semibold text-white">{match.home}</span>
              <span className="text-[10px] text-slate-500">Local{detail?.records.home ? ` · ${detail.records.home}` : ''}</span>
            </div>
            <div className="flex min-w-[6.5rem] flex-col items-center text-center">
              {showScore ? (
                <span className="font-mono text-[26px] leading-none font-bold text-white tabular-nums">
                  {homeScore} <span className="text-slate-500">-</span> {awayScore}
                </span>
              ) : (
                <span className="font-mono text-[22px] leading-none font-bold text-white tabular-nums">{formatLocalTime(match.start)}</span>
              )}
              <span className="mt-1.5 text-[10.5px] text-slate-400">{upperFirst(formatRelativeKickoff(match.start)?.split(' · ')[0] ?? formatLongDay(kickoffDay))}</span>
              <span
                className={`mt-1 rounded-full border px-2 py-px text-[10px] font-semibold ${
                  status === 'live'
                    ? 'border-rose-400/30 bg-rose-400/10 text-rose-300'
                    : status === 'finished'
                      ? 'border-line text-slate-400'
                      : status === 'postponed'
                        ? 'border-amber-400/30 bg-amber-400/10 text-amber-300'
                        : 'border-acid/30 bg-acid/10 text-acid'
                }`}
              >
                {status === 'live' ? `En vivo${live?.detail ? ` · ${live.detail}` : ''}` : status === 'finished' ? 'Finalizado' : status === 'postponed' ? 'Aplazado' : 'Por jugar'}
              </span>
            </div>
            <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
              <TeamCrest name={match.away} sport={match.sport} src={match.awayBadge} size="xl" />
              <span className="line-clamp-2 text-[12.5px] leading-tight font-semibold text-white">{match.away}</span>
              <span className="text-[10px] text-slate-500">Visitante{detail?.records.away ? ` · ${detail.records.away}` : ''}</span>
            </div>
          </div>
          <p className="mt-2 text-center text-[10.5px] text-slate-500">
            {upperFirst(formatLongDay(kickoffDay))} · {formatLocalTime(match.start)} hora de Colombia
            {detail?.venue ? ` · ${detail.venue.name}` : ''}
          </p>
        </header>

        {/* Pestañas */}
        <div role="tablist" aria-label="Secciones de la ficha" className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b border-line/70 px-2 sm:px-4">
          {TABS.map((item) => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`ficha-tab-${item.id}`}
                aria-selected={active}
                aria-controls="ficha-panel"
                onClick={() => setTab(item.id)}
                className={`-mb-px h-10 shrink-0 border-b-2 px-3 text-[12.5px] font-semibold transition ${
                  active ? 'border-acid text-white' : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        {/* Contenido */}
        <div id="ficha-panel" role="tabpanel" aria-labelledby={`ficha-tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-3.5 pt-3 pb-4 sm:px-5">
          {notice}
          {!canBet ? (
            <p className="mb-3 rounded-lg border border-line bg-white/[0.02] px-3 py-2 text-[11px] text-slate-400">
              {status === 'postponed' ? 'Partido aplazado' : 'El partido ya empezó o terminó'}: las selecciones no se pueden agregar al parley.
            </p>
          ) : null}

          {tab === 'resumen' ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">Probabilidad</p>
                <div className="mt-2.5">
                  <ProbabilityBar match={match} outcome={prediction.outcome} />
                </div>
                {prediction.expectedGoals ? (
                  <p className="mt-2 text-[10.5px] text-slate-500">
                    Goles esperados: {prediction.expectedGoals.home.toFixed(2)} – {prediction.expectedGoals.away.toFixed(2)}
                  </p>
                ) : null}
              </div>
              {highlights.length > 0 ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 pt-3">
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">Opciones más probables</p>
                  <ul className="divide-y divide-white/[0.05]">
                    {highlights.map((option) => {
                      const resolved = resolve(option)
                      return (
                        <OptionRow
                          key={`${option.market}-${option.key}`}
                          option={{ ...option, label: `${option.label} · ${option.market === 'Gana' ? 'Ganador' : MARKET_LABELS[option.market]}` }}
                          resolved={resolved}
                          selected={ticketIds.has(resolved.leg.id)}
                          canBet={canBet}
                          onPick={onPick}
                        />
                      )
                    })}
                  </ul>
                </div>
              ) : null}
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">Forma reciente · últimos 5</p>
                {loading ? (
                  <p className="mt-2 text-[11px] text-slate-500">Cargando datos de ESPN…</p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {(['home', 'away'] as const).map((side) => (
                      <div key={side} className="flex items-center gap-2">
                        <TeamCrest name={side === 'home' ? match.home : match.away} sport={match.sport} src={side === 'home' ? match.homeBadge : match.awayBadge} size="sm" />
                        <span className="min-w-0 flex-1 truncate text-[12px] text-slate-200">{side === 'home' ? match.home : match.away}</span>
                        <FormStrip games={detail?.form[side] ?? []} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {detail && (detail.standings.home || detail.standings.away) ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
                    Tabla{detail.standings.title ? ` · ${detail.standings.title}` : ''}
                  </p>
                  <table className="mt-2 w-full text-[11.5px]">
                    <thead>
                      <tr className="text-left text-[10px] text-slate-500">
                        <th className="font-medium">Equipo</th>
                        <th className="w-10 text-right font-medium">Pos.</th>
                        <th className="w-10 text-right font-medium">PJ</th>
                        <th className="w-16 text-right font-medium">{match.sport === 'futbol' ? 'Pts' : 'G-P'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(['home', 'away'] as const).map((side) => {
                        const row = detail.standings[side]
                        return (
                          <tr key={side} className="border-t border-white/[0.05] text-slate-200">
                            <td className="truncate py-1.5">{side === 'home' ? match.home : match.away}</td>
                            <td className="text-right font-mono">{row?.rank ?? '–'}</td>
                            <td className="text-right font-mono">{row?.played ?? '–'}</td>
                            <td className="text-right font-mono">{match.sport === 'futbol' ? (row?.points ?? '–') : (row?.record ?? '–')}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {injuries > 0 && detail ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">Bajas reportadas</p>
                  {(['home', 'away'] as const).map((side) =>
                    detail.injuries[side].length > 0 ? (
                      <div key={side} className="mt-2">
                        <p className="text-[11px] font-semibold text-slate-300">{side === 'home' ? match.home : match.away}</p>
                        <ul className="mt-1 space-y-0.5">
                          {detail.injuries[side].map((item) => (
                            <li key={item.name} className="flex gap-2 text-[11px] text-slate-400">
                              <span className="min-w-0 flex-1 truncate text-slate-200">{item.name}</span>
                              <span className="shrink-0">{item.status}{item.detail ? ` · ${item.detail}` : ''}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null,
                  )}
                </div>
              ) : null}
              <p className="text-[10.5px] text-slate-500">
                {detail?.state === 'ok'
                  ? 'Datos del partido: ESPN (público, sin créditos).'
                  : detail?.message ?? 'Buscando el partido en ESPN…'}
              </p>
            </div>
          ) : null}

          {tab === 'predicciones' ? (
            <div>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
                    {prediction.outcome.draw !== null ? 'Local · Empate · Visitante' : 'Local · Visitante'}
                  </p>
                  {loading ? <span className="text-[10px] text-slate-500">Cargando cuotas…</span> : null}
                </div>
                <div className="mt-2.5">
                  <ProbabilityBar match={match} outcome={prediction.outcome} />
                </div>
                <p
                  className={`mt-2.5 rounded-lg border px-2.5 py-1.5 text-[10.5px] leading-snug ${
                    prediction.source === 'base'
                      ? 'border-amber-400/20 bg-amber-400/[0.05] text-amber-100/90'
                      : 'border-white/[0.06] bg-white/[0.02] text-slate-400'
                  }`}
                >
                  {MODEL_SOURCE_TEXT[prediction.source]} Cuotas en verde: reales. En ámbar: estimadas por el
                  modelo, editables en el ticket.
                </p>
              </div>
              {bestPick?.investigacion?.real ? (
                <section aria-label="Pick con más respaldo" className="mt-3 rounded-xl border border-acid/20 bg-acid/[0.03] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold tracking-[0.08em] text-acid uppercase">Pick con más respaldo</p>
                      <p className="truncate text-[12.5px] font-semibold text-white">
                        {bestPick.investigacion.pick} ·{' '}
                        <span className="font-mono">{formatOdds(bestPick.odds)}</span>{' '}
                        <span className={`text-[10.5px] font-medium ${bestPick.esDatoReal ? 'text-emerald-300' : 'text-amber-200'}`}>
                          {bestPick.esDatoReal ? 'cuota real' : 'cuota estimada · editable'}
                        </span>
                      </p>
                    </div>
                    <AddButton
                      selected={ticketIds.has(bestPick.id)}
                      disabled={!canBet}
                      onClick={() => onPick(bestPick)}
                      label={`${bestPick.investigacion.pick ?? bestPick.selection} (pick con más respaldo)`}
                    />
                  </div>
                  <ResearchPanel research={bestPick.investigacion} />
                </section>
              ) : researchLoading ? (
                <p className="mt-3 text-[10.5px] text-slate-500" aria-live="polite">
                  Investigando forma, goles, tabla y H2H…
                </p>
              ) : !loading && match.sport !== 'tenis' && !research ? (
                <p className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[10.5px] leading-snug text-slate-500">
                  Sin estadísticas suficientes de este partido en ESPN / API-Sports para la investigación previa.
                </p>
              ) : null}
              {prediction.groups.map((group) => (
                <GroupSection key={group.id} group={group} resolve={resolve} ticketIds={ticketIds} canBet={canBet} onPick={onPick} />
              ))}
              {prediction.corners && !prediction.corners.fromMarket ? (
                <p className="mt-1.5 text-[10.5px] text-slate-500">
                  Córners: ninguna API entrega cuotas de este partido; se usa una media de referencia de {prediction.corners.mean.toFixed(1)}.
                </p>
              ) : null}
              {match.sport === 'futbol' ? (
                <section aria-label="Mercados de jugador" className="mt-4">
                  <h3 className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">Mercados de jugador</h3>
                  <div className="space-y-2">
                    {(['Tiro al Arco de Jugador', 'Atajadas del Arquero'] as const).map((market) => (
                      <PlayerMarketCard
                        key={market}
                        market={market}
                        match={match}
                        lineups={detail?.lineups ?? null}
                        realLegs={realLegs}
                        ticketIds={ticketIds}
                        canBet={canBet}
                        onPick={onPick}
                      />
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {tab === 'cuotas' ? (
            <div className="space-y-3">
              {espnRows.length > 0 ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 pt-3">
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
                    {espnOdds?.provider ?? 'DraftKings'} vía ESPN · cuota real
                  </p>
                  <ul className="divide-y divide-white/[0.05]">{espnRows}</ul>
                </div>
              ) : null}
              {realLegs.length > 0 ? (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 pt-3">
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">The Odds API / API-Sports · mediana entre casas</p>
                  <ul className="divide-y divide-white/[0.05]">
                    {realLegs.map((leg) => (
                      <QuoteRow
                        key={leg.id}
                        label={`${leg.market === 'Gana' ? 'Gana' : leg.market} · ${leg.market === 'Gana' || leg.market === 'Gana o Empata' ? leg.selection : leg.line}`}
                        quote={{ market: leg.market, line: leg.line, selection: leg.selection, odds: leg.odds, provider: leg.proveedor === 'API-Sports' ? 'API-Sports' : 'The Odds API', leg }}
                        resolved={{ leg, real: true, provider: null }}
                        selected={ticketIds.has(leg.id)}
                        canBet={canBet}
                        onPick={onPick}
                      />
                    ))}
                  </ul>
                </div>
              ) : null}
              {espnRows.length === 0 && realLegs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line/80 bg-base/30 px-3 py-3 text-[11.5px] leading-snug text-slate-400">
                  {loading
                    ? 'Buscando cuotas reales…'
                    : 'Ninguna fuente publica cuotas reales de este partido ahora. En «Predicciones» puedes agregar selecciones con cuota estimada · editable y ajustarla con la de tu casa.'}
                </p>
              ) : null}
              <p className="text-[10.5px] text-slate-500">
                Las cuotas cambian: confírmalas en tu casa de apuestas antes de jugar. GanaPlay no recibe apuestas.
              </p>
            </div>
          ) : null}

          {tab === 'alineaciones' ? (
            <div>
              {loading ? (
                <p className="text-[11.5px] text-slate-400">Cargando alineaciones…</p>
              ) : hasLineups && detail ? (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <LineupColumn name={match.home} badge={match.homeBadge} match={match} lineup={detail.lineups.home} />
                  <LineupColumn name={match.away} badge={match.awayBadge} match={match} lineup={detail.lineups.away} />
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-line/80 bg-base/30 px-3 py-3 text-[11.5px] leading-snug text-slate-400">
                  {detail?.state === 'ok'
                    ? match.sport === 'baloncesto'
                      ? 'ESPN publica los titulares de la NBA cuando empieza el partido.'
                      : 'Alineaciones aún no publicadas: ESPN las publica alrededor de una hora antes del inicio.'
                    : (detail?.message ?? 'Sin datos de alineaciones.')}
                </p>
              )}
              {injuries > 0 && detail ? (
                <p className="mt-2 text-[10.5px] text-slate-500">Bajas reportadas: mira la pestaña «Resumen».</p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Pie: ticket */}
        <footer className="flex shrink-0 items-center gap-2 border-t border-line/70 px-3.5 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-5">
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-slate-400">
            {ticketCount > 0 ? `${ticketCount} ${ticketCount === 1 ? 'selección' : 'selecciones'} en el parley · montos en COP en el ticket` : 'Agrega selecciones al parley; el ticket calcula el retorno en COP'}
          </span>
          {onOpenTicket && ticketCount > 0 ? (
            <button
              type="button"
              onClick={onOpenTicket}
              className="inline-flex h-9 shrink-0 items-center rounded-lg bg-acid px-3 text-[12px] font-bold text-black hover:bg-[#8cc2ff]"
            >
              Ver parley ({ticketCount}) →
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 shrink-0 items-center rounded-lg border border-line px-3 text-[12px] font-semibold text-slate-300 hover:text-white"
            >
              Cerrar
            </button>
          )}
        </footer>
      </section>
    </div>,
    document.body,
  )
}
