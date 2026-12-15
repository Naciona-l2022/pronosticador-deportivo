import type { SVGProps } from 'react'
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

export function LogoIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <path d="M4 17.5 9.5 12l4 3.5L20 7.5" />
      <path d="M15 7.5h5v5" />
      <circle cx="4" cy="17.5" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function SportIcon({ sport, ...props }: IconProps & { sport: Sport }) {
  if (sport === 'futbol') {
    return (
      <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
        <circle cx="12" cy="12" r="9" />
        <path d="m12 7.2 4.1 3-1.6 4.6H9.5L7.9 10.2z" />
        <path d="M12 3v4.2M4.2 9.5l3.7.7M19.8 9.5l-3.7.7M7.2 20l2.3-5.2M16.8 20l-2.3-5.2" />
      </svg>
    )
  }

  if (sport === 'baloncesto') {
    return (
      <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
        <circle cx="12" cy="12" r="9" />
        <path d="M3.2 9.2c5 1.7 12.6 1.7 17.6 0M3.2 14.8c5-1.7 12.6-1.7 17.6 0M12 3v18" />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 24 24" {...strokeProps} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M6.3 4.7c3.7 3.4 3.7 11.2 0 14.6M17.7 4.7c-3.7 3.4-3.7 11.2 0 14.6" />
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
