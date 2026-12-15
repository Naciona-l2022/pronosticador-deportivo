import { LogoIcon } from './icons'

export function Footer() {
  return (
    <footer className="mt-14 border-t border-line/70 bg-base/60">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-4 py-8 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-acid text-black">
            <LogoIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="text-xs font-semibold text-slate-200">
              Pronosticador <span className="text-acid">Pro</span>
            </p>
            <p className="text-[10px] text-slate-400">Fútbol · Baloncesto · Tenis</p>
          </div>
        </div>

        <p className="max-w-xl text-[10.5px] leading-relaxed text-slate-400 md:text-right">
          Las selecciones marcadas «En vivo» usan cuotas de una API deportiva; las
          marcadas «Respaldo» son datos de demostración. Análisis y retornos son
          estimaciones y no constituyen recomendaciones de apuesta. Juego
          responsable · +18.
        </p>
      </div>
    </footer>
  )
}
