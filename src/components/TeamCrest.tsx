import { useState } from 'react'
import { competitionBadge, crestImageFor, teamColors, teamInitials } from '../data/crests'
import type { ParleyLeg, Sport } from '../types'
import { parseEvent, selectionSide } from '../utils/matches'

type CrestSize = 'xs' | 'sm' | 'md'

const SIZE_PX: Record<CrestSize, number> = { xs: 18, sm: 22, md: 28 }

interface TeamCrestProps {
  name: string
  sport: Sport
  /** URL real del escudo, si la fuente la entrega. */
  src?: string | null
  size?: CrestSize
  className?: string
}

/** Escudo para fútbol, círculo para baloncesto y monograma para tenis. */
function CrestShape({ sport, bg }: { sport: Sport; bg: string }) {
  const stroke = 'rgba(255,255,255,0.16)'
  if (sport === 'futbol') {
    return (
      <path
        d="M16 1.5 29.5 5.5V17c0 8.6-6 14.2-13.5 17.5C8.5 31.2 2.5 25.6 2.5 17V5.5Z"
        fill={bg}
        stroke={stroke}
      />
    )
  }
  if (sport === 'baloncesto') {
    return <circle cx="16" cy="18" r="15" fill={bg} stroke={stroke} />
  }
  return <rect x="1.5" y="3.5" width="29" height="29" rx="8" fill={bg} stroke={stroke} />
}

/**
 * Insignia de equipo o jugador. Usa la imagen real si existe; si no hay o
 * falla al cargar, muestra iniciales con el color del equipo (nunca un cuadro roto).
 */
export function TeamCrest({ name, sport, src, size = 'sm', className = '' }: TeamCrestProps) {
  const image = src ?? crestImageFor(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const px = SIZE_PX[size]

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
        onError={() => setFailedSrc(image)}
        className={`shrink-0 object-contain ${className}`}
        style={{ width: px, height: px }}
      />
    )
  }

  const [bg, fg] = teamColors(name)
  const initials = teamInitials(name, sport)
  const fontSize = initials.length >= 3 ? 10.5 : 13

  return (
    <svg
      viewBox="0 0 32 36"
      width={px}
      height={(px * 36) / 32}
      role="img"
      aria-label={name}
      className={`shrink-0 ${className}`}
    >
      <title>{name}</title>
      <CrestShape sport={sport} bg={bg} />
      <text
        x="16"
        y="19"
        textAnchor="middle"
        dominantBaseline="middle"
        fill={fg}
        fontSize={fontSize}
        fontWeight={700}
        fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
        letterSpacing="0.2"
      >
        {initials}
      </text>
    </svg>
  )
}

interface CrestPairProps {
  home: string
  away: string
  sport: Sport
  homeSrc?: string | null
  awaySrc?: string | null
  size?: CrestSize
}

/** Dos insignias superpuestas para mercados de partido (goles, esquinas…). */
export function CrestPair({ home, away, sport, homeSrc, awaySrc, size = 'xs' }: CrestPairProps) {
  return (
    <span className="flex shrink-0 items-center">
      <TeamCrest name={home} sport={sport} src={homeSrc} size={size} />
      <TeamCrest name={away} sport={sport} src={awaySrc} size={size} className="-ml-1.5" />
    </span>
  )
}

/** Insignia compacta de liga o torneo (ATP, WTA, NBA, PL…). */
export function CompetitionBadge({ competition }: { competition: string }) {
  const { colors, label } = competitionBadge(competition)
  return (
    <span
      className="inline-grid h-5 min-w-7 shrink-0 place-items-center rounded px-1 text-[11px] font-bold tracking-wide"
      style={{ backgroundColor: colors[0], color: colors[1] }}
      title={competition}
      aria-hidden="true"
    >
      {label}
    </span>
  )
}

/**
 * Insignia para una pata: el equipo o jugador elegido o, si la apuesta es
 * sobre el partido (goles, esquinas, ambos marcan…), ambos lados.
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
  if (!sides) return <TeamCrest name={leg.selection} sport={leg.sport} size={size} />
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
      size={size === 'md' ? 'sm' : 'xs'}
    />
  )
}
