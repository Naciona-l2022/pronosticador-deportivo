import { useState, type FormEvent, type InputHTMLAttributes } from 'react'
import { authErrorMessage, loginUser, registerUser } from '../../services/userService'
import { BrandMark, BrandName } from '../BrandLogo'

type Tab = 'login' | 'register'

const inputClass =
  'h-10 w-full rounded-lg border border-line bg-base/60 px-3 text-[13px] text-white outline-none placeholder:text-slate-500 focus:border-acid/50 focus:ring-2 focus:ring-acid/20'

function Field({
  label,
  ...props
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-semibold text-slate-300">{label}</span>
      <input {...props} className={inputClass} />
    </label>
  )
}

/** Pantalla de acceso: pestañas "Iniciar sesión" y "Registrarse". */
export function AuthScreen() {
  const [tab, setTab] = useState<Tab>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function switchTab(next: Tab) {
    setTab(next)
    setError(null)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (tab === 'register' && fullName.trim().length < 3) {
      setError('Escribe tu nombre completo.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (tab === 'login') await loginUser(email, password)
      else await registerUser(fullName, email, password)
      // La sesión la detecta AuthGate (onAuthStateChanged).
    } catch (caught) {
      setError(authErrorMessage(caught))
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-base px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center gap-3 text-center">
          <BrandMark />
          <BrandName />
          <p className="text-[12px] text-slate-400">
            Parleys de fútbol, baloncesto y tenis · montos en pesos colombianos
          </p>
        </div>

        <div className="mt-6 min-w-0 overflow-hidden rounded-2xl border card-premium">
          <div role="tablist" aria-label="Acceso" className="grid grid-cols-2 border-b border-line">
            {(
              [
                ['login', 'Iniciar sesión'],
                ['register', 'Registrarse'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => switchTab(id)}
                className={`h-11 text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none ${
                  tab === id
                    ? 'border-b-2 border-acid text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3 p-4" noValidate>
            {tab === 'register' ? (
              <Field
                label="Nombre completo"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                required
              />
            ) : null}
            <Field
              label="Correo"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <Field
              label="Contraseña"
              type="password"
              autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={6}
              required
            />

            {error ? (
              <p role="alert" className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              className="h-10 w-full rounded-lg bg-acid text-[13px] font-semibold text-[#0b0e13] transition-colors hover:bg-[#d3f08a] focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:outline-none disabled:cursor-wait disabled:opacity-70"
            >
              {busy ? 'Un momento…' : tab === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}
            </button>

            {tab === 'register' ? (
              <p className="text-[11px] leading-snug text-slate-500">
                Tu cuenta quedará pendiente hasta que el administrador la apruebe.
              </p>
            ) : null}
          </form>
        </div>
      </div>
    </div>
  )
}
