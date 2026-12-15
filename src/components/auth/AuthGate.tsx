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
    <div className="flex items-center gap-1.5">
      {isSuperadmin ? (
        <button
          type="button"
          onClick={() => setAdminOpen(true)}
          className="h-9 rounded-lg border border-acid/35 bg-acid/10 px-3 text-[12px] font-semibold text-acid transition-colors hover:bg-acid/20 focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
        >
          Administrar usuarios
        </button>
      ) : null}
      <button
        type="button"
        onClick={signOut}
        title={user.email ?? undefined}
        className="h-9 rounded-lg border border-line px-3 text-[12px] font-semibold text-slate-300 transition-colors hover:bg-white/[0.05] hover:text-white focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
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
