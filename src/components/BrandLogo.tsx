import logoUrl from '../logo.png'

type BrandSize = 'sm' | 'md'

const SIZE_CLASS: Record<BrandSize, { image: string; name: string }> = {
  sm: { image: 'h-8 w-8', name: 'text-[13px]' },
  md: { image: 'h-10 w-10 sm:h-11 sm:w-11', name: 'text-[16px] sm:text-[17px]' },
}

/** Logo de GanaPlay (imagen cuadrada con fondo propio). */
export function BrandMark({ size = 'md' }: { size?: BrandSize }) {
  return (
    <img
      src={logoUrl}
      alt=""
      width={192}
      height={192}
      decoding="async"
      className={`${SIZE_CLASS[size].image} shrink-0 rounded-xl object-contain shadow-[0_0_20px_-6px_rgb(245_197_66_/_0.55)] ring-1 ring-gold/25`}
    />
  )
}

/** Nombre de la marca: "Gana" en blanco y "Play" en el dorado del logo. */
export function BrandName({ size = 'md' }: { size?: BrandSize }) {
  return (
    <span
      className={`${SIZE_CLASS[size].name} leading-none font-bold tracking-tight text-white text-glow-white`}
    >
      Gana<span className="bg-gradient-to-b from-[#ffe08a] to-gold bg-clip-text text-transparent text-glow-gold">Play</span>
    </span>
  )
}
