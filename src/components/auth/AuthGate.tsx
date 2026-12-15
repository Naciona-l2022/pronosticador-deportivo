import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { firebaseServices, isSuperadminEmail, missingFirebaseConfig } from '../../services/firebase'
import {
  authErrorMessage,
  ensureUserProfile,
  logoutUser,
  watchAuth,
  watchUserProfile,
  type UserProfile,
} from '../../services/userService'
import { AccessNotice } from './AccessNotice'
import { AdminPanel } from './AdminPanel'
import { AuthScreen } from './AuthScreen'

interface AuthGateProps {
  /** La app: recibe los botones de cuenta y el uid del usuario aprobado. */
  children: (headerActions: ReactNode, uid: string) => ReactNode
}

type ProfileState =
  | { kind: 'loading' }
  | { kind: 'ready'; profile: UserProfile | null }
  | { kind: 'error'; message: string }

/**
 * Bloquea GanaPlay hasta que haya sesión y la cuenta esté aprobada.
 * Pendiente o quitada: mensaje claro y "Cerrar sesión", sin parleys ni centro.
 */
export function AuthGate({ children }: AuthGateProps) {
  const configured = firebaseServices() !== null
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [profileState, setProfileState] = useState<ProfileState>({ kind: 'loading' })
  const [adminOpen, setAdminOpen] = useState(false)

  useEffect(() => {
    if (!configured) return
    return watchAuth((next) => {
      setUser(next)
      setProfileState({ kind: 'loading' })
      if (!next) setAdminOpen(false)
    })
  }, [configured])

  useEffect(() => {
    if (!user) return
    let unsubscribe: (() => void) | null = null
    let active = true
    // Primero se garantiza el documento (Superadministrador incluido) y luego
    // se escucha en tiempo real: la aprobación se refleja sin recargar.
    ensureUserProfile(user)
      .catch(() => {
        // Si no se pudo escribir, el listener muestra lo que haya.
      })
      .finally(() => {
        if (!active) return
        unsubscribe = watchUserProfile(
          user.uid,
          (profile) => setProfileState({ kind: 'ready', profile }),
          (error) => setProfileState({ kind: 'error', message: authErrorMessage(error) }),
        )
      })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [user])

  const signOut = useCallback(() => {
    void logoutUser()
  }, [])
  const closeAdmin = useCallback(() => setAdminOpen(false), [])

  if (!configured) {
    return (
      <AccessNotice
        tone="danger"
        title="Falta configurar Firebase"
        message={`Define en .env: ${missingFirebaseConfig.join(', ')}. Luego reinicia el servidor o vuelve a compilar.`}
      />
    )
  }
  if (user === undefined) return <AccessNotice title="Cargando GanaPlay…" message="Verificando tu sesión." />
  if (user === null) return <AuthScreen />

  if (profileState.kind === 'loading') {
    return <AccessNotice title="Cargando tu cuenta…" message="Consultando tu estado de acceso." onSignOut={signOut} />
  }
  if (profileState.kind === 'error') {
    return (
      <AccessNotice
        tone="danger"
        title="No se pudo verificar tu cuenta"
        message={`${profileState.message} Si el problema sigue, avisa al administrador.`}
        email={user.email}
        onSignOut={signOut}
      />
    )
  }

  const profile = profileState.profile
  const isSuperadmin = profile?.role === 'superadmin' || isSuperadminEmail(user.email)
  const approved = isSuperadmin || profile?.status === 'approved'

  if (!approved) {
    const revoked = profile?.status === 'revoked'
    return (
      <AccessNotice
        tone={revoked ? 'danger' : 'warning'}
        title={revoked ? 'Tu acceso fue quitado' : 'Cuenta pendiente de aprobación'}
        message={
          revoked
            ? 'El administrador quitó tu acceso a GanaPlay. Si crees que es un error, comunícate con él.'
            : 'Tu cuenta está pendiente de aprobación por el administrador. Podrás entrar a los parleys y al centro de partidos en cuanto la apruebe; esta pantalla se actualiza sola.'
        }
        email={user.email}
        onSignOut={signOut}
      />
    )
  }

  const headerActions = (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {isSuperadmin ? (
        <button
          type="button"
          onClick={() => setAdminOpen(true)}
          className="h-8 rounded-full border border-gold/40 bg-gradient-to-r from-gold/[0.12] to-emerald-500/[0.08] px-3 text-[11.5px] font-semibold text-[#ffe08a] shadow-[0_0_16px_-6px_rgb(245_197_66_/_0.7)] transition-all hover:border-gold/70 hover:shadow-[0_0_20px_-4px_rgb(245_197_66_/_0.8)] focus-visible:ring-2 focus-visible:ring-gold/50 focus-visible:outline-none sm:h-9 sm:text-[12px]"
        >
          Administrar usuarios
        </button>
      ) : null}
      <button
        type="button"
        onClick={signOut}
        title={user.email ?? undefined}
        className="glass h-8 rounded-full border border-white/10 px-3 text-[11.5px] font-semibold text-slate-300 shadow-[inset_0_1px_0_rgb(255_255_255_/_0.06)] transition-colors hover:border-white/20 hover:bg-white/[0.06] hover:text-white focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none sm:h-9 sm:text-[12px]"
      >
        Cerrar sesión
      </button>
    </div>
  )

  return (
    <>
      {children(headerActions, user.uid)}
      {adminOpen && isSuperadmin ? <AdminPanel currentUid={user.uid} onClose={closeAdmin} /> : null}
    </>
  )
}
