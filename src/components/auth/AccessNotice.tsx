import { BrandMark, BrandName } from '../BrandLogo'

interface AccessNoticeProps {
  title: string
  message: string
  email?: string | null
  tone?: 'warning' | 'danger' | 'neutral'
  onSignOut?: () => void
}

const TONE_CLASS = {
  warning: 'border-amber-400/25 bg-amber-400/[0.07] text-amber-100',
  danger: 'border-rose-400/25 bg-rose-500/10 text-rose-100',
  neutral: 'border-line bg-panel text-slate-200',
}

/** Pantalla de espera o bloqueo (pendiente, acceso quitado, error). */
export function AccessNotice({ title, message, email, tone = 'neutral', onSignOut }: AccessNoticeProps) {
  return (
    <div className="grid min-h-screen place-items-center bg-base px-4 py-10">
      <div className="w-full max-w-md text-center">
        <div className="flex flex-col items-center gap-3">
          <BrandMark />
          <BrandName />
        </div>
        <div className={`mt-6 rounded-xl border p-5 ${TONE_CLASS[tone]}`} role="status">
          <p className="text-[15px] font-semibold">{title}</p>
          <p className="mt-2 text-[12.5px] leading-relaxed opacity-90">{message}</p>
          {email ? <p className="mt-3 font-mono text-[11.5px] opacity-70">{email}</p> : null}
        </div>
        {onSignOut ? (
          <button
            type="button"
            onClick={onSignOut}
            className="mt-4 h-10 rounded-lg border border-line px-5 text-[13px] font-semibold text-slate-200 transition-colors hover:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
          >
            Cerrar sesión
          </button>
        ) : null}
      </div>
    </div>
  )
}
