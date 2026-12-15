import { useEffect, useState } from 'react'
import {
  authErrorMessage,
  setUserStatus,
  watchAllUsers,
  type UserProfile,
  type UserStatus,
} from '../../services/userService'
import { XIcon } from '../icons'

const STATUS_LABEL: Record<UserStatus, { label: string; className: string }> = {
  pending: { label: 'Pendiente', className: 'border-amber-400/30 bg-amber-400/10 text-amber-200' },
  approved: { label: 'Aprobado', className: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200' },
  revoked: { label: 'Quitado', className: 'border-rose-400/30 bg-rose-500/10 text-rose-200' },
}

const dateFormatter = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Bogota',
})

interface AdminPanelProps {
  currentUid: string
  onClose: () => void
}

/** Lista de usuarios con Aprobar / Quitar acceso (solo Superadministrador). */
export function AdminPanel({ currentUid, onClose }: AdminPanelProps) {
  const [users, setUsers] = useState<UserProfile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyUid, setBusyUid] = useState<string | null>(null)

  useEffect(
    () =>
      watchAllUsers(
        (list) => {
          setUsers(list)
          setError(null)
        },
        (caught) => setError(authErrorMessage(caught)),
      ),
    [],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function change(user: UserProfile, status: 'approved' | 'revoked') {
    setBusyUid(user.uid)
    setError(null)
    try {
      await setUserStatus(user.uid, status)
    } catch (caught) {
      setError(authErrorMessage(caught))
    } finally {
      setBusyUid(null)
    }
  }

  const pending = users?.filter((user) => user.status === 'pending').length ?? 0

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 px-3 py-8 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-users-title"
        className="w-full max-w-4xl min-w-0 overflow-hidden rounded-2xl border card-premium shadow-2xl"
      >
        <header className="flex items-center gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 id="admin-users-title" className="text-[15px] font-semibold text-white">
              Administrar usuarios
            </h2>
            <p className="mt-0.5 text-[11.5px] text-slate-400">
              {users === null
                ? 'Cargando usuarios…'
                : `${users.length} ${users.length === 1 ? 'usuario' : 'usuarios'} · ${pending} ${
                    pending === 1 ? 'pendiente' : 'pendientes'
                  } de aprobación`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel"
            className="grid h-8 w-8 place-items-center rounded-lg border border-line text-slate-300 hover:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-acid/40 focus-visible:outline-none"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </header>

        {error ? (
          <p role="alert" className="border-b border-rose-400/20 bg-rose-500/10 px-4 py-2 text-[12px] text-rose-200">
            {error}
          </p>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[12.5px]">
            <thead className="border-b border-line text-[11px] tracking-[0.04em] text-muted uppercase">
              <tr>
                <th className="px-4 py-2 font-semibold">Nombre completo</th>
                <th className="px-4 py-2 font-semibold">Correo</th>
                <th className="px-4 py-2 font-semibold">Fecha de registro</th>
                <th className="px-4 py-2 font-semibold">Estado</th>
                <th className="px-4 py-2 text-right font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {users?.map((user) => {
                const status = STATUS_LABEL[user.status]
                const isSelf = user.uid === currentUid
                const isAdmin = user.role === 'superadmin'
                const busy = busyUid === user.uid
                return (
                  <tr key={user.uid} className="border-b border-line/60 last:border-b-0">
                    <td className="px-4 py-2.5 font-semibold text-slate-100">
                      {user.fullName || '—'}
                      {isAdmin ? (
                        <span className="ml-1.5 rounded border border-acid/30 bg-acid/10 px-1 py-px text-[10px] font-semibold text-acid">
                          Superadmin
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{user.email}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-400">
                      {user.createdAt ? dateFormatter.format(user.createdAt) : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${status.className}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      {isAdmin || isSelf ? (
                        <p className="text-right text-[11px] text-slate-500">Cuenta de administrador</p>
                      ) : (
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy || user.status === 'approved'}
                            onClick={() => change(user, 'approved')}
                            className="h-8 rounded-lg bg-emerald-500/90 px-3 text-[12px] font-semibold text-[#06140c] transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-slate-500"
                          >
                            Aprobar
                          </button>
                          <button
                            type="button"
                            disabled={busy || user.status === 'revoked'}
                            onClick={() => change(user, 'revoked')}
                            className="h-8 rounded-lg border border-rose-400/40 px-3 text-[12px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:border-line disabled:text-slate-500"
                          >
                            Quitar acceso
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
              {users?.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    Todavía no hay usuarios registrados.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
