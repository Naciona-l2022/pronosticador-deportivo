import { useId, type SVGProps } from 'react'
import type { Sport } from '../types'

type IconProps = SVGProps<SVGSVGElement>

const strokeProps = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

/** Identificador único y seguro para url(#id) dentro del SVG. */
function useSvgId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
}

type SportIconProps = IconProps & { sport: Sport }

/**
 * Íconos de deporte a color, dibujados en SVG (no emojis): se ven iguales en
 * Windows, Android, iOS y escritorio. Tamaño típico `h-4 w-4` con `shrink-0`.
 */
export function SportIcon({ sport, className, ...props }: SportIconProps) {
  const classes = ['shrink-0', className].filter(Boolean).join(' ')
  if (sport === 'futbol') return <SoccerBall className={classes} {...props} />
  if (sport === 'baloncesto') return <Basketball className={classes} {...props} />
  return <TennisBall className={classes} {...props} />
}

function SoccerBall(props: IconProps) {
  const fill = useSvgId('soccer-fill')
  const clip = useSvgId('soccer-clip')
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <defs>
        <radialGradient id={fill} cx="0.36" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.65" stopColor="#e8edf3" />
          <stop offset="1" stopColor="#aeb8c6" />
        </radialGradient>
        <clipPath id={clip}>
          <circle cx="12" cy="12" r="10.25" />
        </clipPath>
      </defs>
      <circle cx="12" cy="12" r="10.25" fill={`url(#${fill})`} />
      <g clipPath={`url(#${clip})`}>
        <g fill="#111827">
          <path d="M12 8.3L15.52 10.86L14.17 14.99L9.83 14.99L8.48 10.86Z" />
          <path d="M12 4.6L8.67 2.18L9.94 -1.73L14.06 -1.73L15.33 2.18Z" />
          <path d="M19.04 9.71L20.31 5.8L24.42 5.8L25.7 9.71L22.37 12.13Z" />
          <path d="M16.35 17.99L20.46 17.99L21.74 21.9L18.41 24.32L15.08 21.9Z" />
          <path d="M7.65 17.99L8.92 21.9L5.59 24.32L2.26 21.9L3.54 17.99Z" />
          <path d="M4.96 9.71L1.63 12.13L-1.7 9.71L-0.42 5.8L3.69 5.8Z" />
        </g>
        <path
          d="M12 8.3L12 4.6M15.52 10.86L19.04 9.71M14.17 14.99L16.35 17.99M9.83 14.99L7.65 17.99M8.48 10.86L4.96 9.71M15.33 2.18L20.31 5.8M22.37 12.13L20.46 17.99M15.08 21.9L8.92 21.9M3.54 17.99L1.63 12.13M3.69 5.8L8.67 2.18"
          fill="none"
          stroke="#111827"
          strokeWidth="1"
          strokeLinecap="round"
        />
      </g>
      <circle cx="12" cy="12" r="10.25" fill="none" stroke="#0b1220" strokeOpacity="0.55" strokeWidth="0.9" />
    </svg>
  )
}

function Basketball(props: IconProps) {
  const fill = useSvgId('basket-fill')
  const clip = useSvgId('basket-clip')
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <defs>
        <radialGradient id={fill} cx="0.35" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#ffb065" />
          <stop offset="0.55" stopColor="#f47a1f" />
          <stop offset="1" stopColor="#b9480b" />
        </radialGradient>
        <clipPath id={clip}>
          <circle cx="12" cy="12" r="10.25" />
        </clipPath>
      </defs>
      <circle cx="12" cy="12" r="10.25" fill={`url(#${fill})`} />
      <path
        clipPath={`url(#${clip})`}
        d="M12 1.5V22.5M1.5 12H22.5M5.1 4.1C8.9 7.4 8.9 16.6 5.1 19.9M18.9 4.1C15.1 7.4 15.1 16.6 18.9 19.9"
        fill="none"
        stroke="#3a1606"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="10.25" fill="none" stroke="#3a1606" strokeWidth="1" />
    </svg>
  )
}

function TennisBall(props: IconProps) {
  const fill = useSvgId('tennis-fill')
  const clip = useSvgId('tennis-clip')
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <defs>
        <radialGradient id={fill} cx="0.35" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#f2ff8a" />
          <stop offset="0.55" stopColor="#d4ec2c" />
          <stop offset="1" stopColor="#93ad12" />
        </radialGradient>
        <clipPath id={clip}>
          <circle cx="12" cy="12" r="10.25" />
        </clipPath>
      </defs>
      <circle cx="12" cy="12" r="10.25" fill={`url(#${fill})`} />
      <path
        clipPath={`url(#${clip})`}
        d="M4.2 3.6C9.6 7.2 9.6 16.8 4.2 20.4M19.8 3.6C14.4 7.2 14.4 16.8 19.8 20.4"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="10.25" fill="none" stroke="#5b6c06" strokeOpacity="0.7" strokeWidth="0.9" />
    </svg>
  )
}

export function LayersIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="m12 3 9 4.8-9 4.8-9-4.8L12 3Z" />
      <path d="m3 12.2 9 4.8 9-4.8M3 16.4l9 4.8 9-4.8" />
    </svg>
  )
}

export function SearchIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </svg>
  )
}

export function SparklesIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9 12 3.5Z" />
      <path d="M19 16.5 19.7 19l2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7.7-2.5Z" />
    </svg>
  )
}

export function CheckIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="m5 12.5 4.5 4.5L19 6.8" />
    </svg>
  )
}

export function XIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

export function PlusIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

export function ChartIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="M4 20V5M4 20h16" />
      <path d="M7.5 16v-4M11.5 16V8M15.5 16v-6M19.5 16v-3" />
    </svg>
  )
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="M20 11a8 8 0 1 0-2.3 6.3" />
      <path d="M20 4v7h-7" />
    </svg>
  )
}

export function FilterIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="M4 6h16M7 12h10M10 18h4" />
    </svg>
  )
}

export function CalendarIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  )
}
