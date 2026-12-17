import { useState } from 'react'
import { clubInitials, competitionLabel } from '../data/crests'
import { useCrest } from '../services/crestService'
import type { ParleyLeg, Sport } from '../types'
import { parseEvent, selectionSide } from '../utils/matches'

type CrestSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const SIZE_PX: Record<CrestSize, number> = { xs: 16, sm: 20, md: 24, lg: 28, xl: 48 }

interface TeamCrestProps {
  name: string
  sport: Sport
  /** URL real del escudo, si la fuente la entrega. */
  src?: string | null
  size?: CrestSize
  className?: string
}

/**
 * Respaldo discreto cuando no hay imagen real: contorno fino y neutro.
 * Fútbol: escudo vacío. Baloncesto: balón. Tenis: pelota (nunca un escudo de club).
 */
function CrestPlaceholder({
  sport,
  px,
  title,
  pending,
  className,
}: {
  sport: Sport
  px: number
  title: string
  pending: boolean
  className: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={px}
      height={px}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label={title}
      className={`shrink-0 text-slate-600 ${pending ? 'animate-pulse' : ''} ${className}`}
    >
      <title>{title}</title>
      {sport === 'futbol' ? (
        <path d="M12 3 19 5.5V11c0 4.6-3 8-7 10-4-2-7-5.4-7-10V5.5Z" />
      ) : sport === 'baloncesto' ? (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.5 12h17M12 3.5v17M6 6.2c2.2 1.6 3.5 3.6 3.5 5.8S8.2 16.2 6 17.8M18 6.2c-2.2 1.6-3.5 3.6-3.5 5.8s1.3 4.2 3.5 5.8" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M5.2 6.8c2.6 1.4 4 3.2 4 5.2s-1.4 3.8-4 5.2M18.8 6.8c-2.6 1.4-4 3.2-4 5.2s1.4 3.8 4 5.2" />
        </>
      )}
    </svg>
  )
}

/**
 * Respaldo cuando, tras probar las variantes de nombre, no hay escudo real:
 * círculo neutro con las iniciales del club. Mismo tamaño que la imagen para
 * no mover el alineado de la fila.
 */
function InitialsBadge({ name, px, className }: { name: string; px: number; className: string }) {
  const initials = clubInitials(name)
  return (
    <span
      role="img"
      aria-label={`${name} (sin escudo disponible)`}
      title={name}
      className={`inline-grid shrink-0 place-items-center rounded-full border border-slate-600/70 bg-white/[0.04] font-semibold tracking-tight text-slate-400 select-none ${className}`}
      style={{
        width: px,
        height: px,
        fontSize: Math.max(7, Math.round(px * (initials.length > 1 ? 0.38 : 0.46))),
        lineHeight: 1,
      }}
    >
      {initials}
    </span>
  )
}

/**
 * Escudo real del equipo (TheSportsDB o URL de la fuente) con object-contain.
 * Si no existe o falla al cargar, se muestra el respaldo discreto.
 */
export function TeamCrest({ name, sport, src, size = 'sm', className = '' }: TeamCrestProps) {
  const lookup = useCrest(sport === 'tenis' || src ? null : name, sport)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const px = SIZE_PX[size]
  const image =
    sport === 'tenis' ? null : (src ?? (lookup.status === 'found' ? lookup.url : null))

  if (image && failedSrc !== image) {
    return (
      <img
        src={image}
        alt=""
        title={name}
        width={px}
        height={px}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailedSrc(image)}
        className={`shrink-0 object-contain ${className}`}
        style={{ width: px, height: px }}
      />
    )
  }

  // Buscando (o tenis): contorno discreto. Sin escudo real: iniciales.
  const searching = lookup.status === 'pending' || lookup.status === 'idle'
  if (sport === 'tenis' || (searching && !failedSrc && !src)) {
    return (
      <CrestPlaceholder
        sport={sport}
        px={px}
        title={name}
        pending={lookup.status === 'pending'}
        className={className}
      />
    )
  }
  return <InitialsBadge name={name} px={px} className={className} />
}

interface CrestPairProps {
  home: string
  away: string
  sport: Sport
  homeSrc?: string | null
  awaySrc?: string | null
  size?: CrestSize
}

/** Dos escudos para mercados de partido (goles, esquinas, ambos marcan…). */
export function CrestPair({ home, away, sport, homeSrc, awaySrc, size = 'xs' }: CrestPairProps) {
  if (sport === 'tenis') {
    return <TeamCrest name={`${home} vs ${away}`} sport={sport} size={size} />
  }
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <TeamCrest name={home} sport={sport} src={homeSrc} size={size} />
      <TeamCrest name={away} sport={sport} src={awaySrc} size={size} />
    </span>
  )
}

/** Sigla sobria de liga o torneo (ATP, WTA, NBA, PL…). */
export function CompetitionBadge({ competition }: { competition: string }) {
  return (
    <span
      className="inline-block min-w-7 shrink-0 text-center font-mono text-[10.5px] font-semibold text-slate-500"
      title={competition}
      aria-hidden="true"
    >
      {competitionLabel(competition)}
    </span>
  )
}

/**
 * Escudo para una pata: el del equipo elegido o, si la apuesta es sobre el
 * partido, ambos. En tenis, la pelota.
 */
export function LegCrest({
  leg,
  size = 'sm',
}: {
  leg: Pick<ParleyLeg, 'event' | 'selection' | 'sport' | 'escudos'>
  size?: CrestSize
}) {
  const sides = parseEvent(leg.event)
  const side = selectionSide(leg)
  if (leg.sport === 'tenis' || !sides) {
    return <TeamCrest name={leg.selection} sport={leg.sport} size={size} />
  }
  if (side) {
    const src = side === sides.home ? leg.escudos?.local : leg.escudos?.visitante
    return <TeamCrest name={side} sport={leg.sport} src={src} size={size} />
  }
  return (
    <CrestPair
      home={sides.home}
      away={sides.away}
      sport={leg.sport}
      homeSrc={leg.escudos?.local}
      awaySrc={leg.escudos?.visitante}
      size={size === 'md' || size === 'lg' ? 'sm' : 'xs'}
    />
  )
}
