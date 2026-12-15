import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth'
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type DocumentData,
  type Timestamp,
} from 'firebase/firestore'
import { firebaseServices, isSuperadminEmail } from './firebase'

export type UserRole = 'superadmin' | 'user'
export type UserStatus = 'approved' | 'pending' | 'revoked'

/** Documento users/{uid} en Firestore. */
export interface UserProfile {
  uid: string
  fullName: string
  email: string
  role: UserRole
  status: UserStatus
  /** Fecha de registro (null mientras el servidor asigna el timestamp). */
  createdAt: Date | null
}

const USERS = 'users'

function services() {
  const ready = firebaseServices()
  if (!ready) throw new Error('Firebase no está configurado.')
  return ready
}

function toDate(value: unknown): Date | null {
  if (!value) return null
  if (typeof value === 'string') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  if (typeof (value as Timestamp).toDate === 'function') return (value as Timestamp).toDate()
  return null
}

function toProfile(uid: string, data: DocumentData): UserProfile {
  const role: UserRole = data.role === 'superadmin' ? 'superadmin' : 'user'
  const status: UserStatus =
    data.status === 'approved' || data.status === 'revoked' ? data.status : 'pending'
  return {
    uid,
    fullName: typeof data.fullName === 'string' ? data.fullName : '',
    email: typeof data.email === 'string' ? data.email : '',
    role,
    status,
    createdAt: toDate(data.createdAt),
  }
}

/** Rol y estado iniciales: el Superadministrador entra aprobado. */
function initialAccess(email: string): { role: UserRole; status: UserStatus } {
  return isSuperadminEmail(email)
    ? { role: 'superadmin', status: 'approved' }
    : { role: 'user', status: 'pending' }
}

/** Registro con correo y contraseña + documento users/{uid}. */
export async function registerUser(fullName: string, email: string, password: string): Promise<void> {
  const { auth, db } = services()
  const cleanName = fullName.trim()
  const cleanEmail = email.trim().toLowerCase()
  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password)
  await updateProfile(credential.user, { displayName: cleanName }).catch(() => {
    // El nombre también queda en Firestore: no bloquea el registro.
  })
  await setDoc(doc(db, USERS, credential.user.uid), {
    fullName: cleanName,
    email: cleanEmail,
    ...initialAccess(cleanEmail),
    createdAt: serverTimestamp(),
  })
}

export async function loginUser(email: string, password: string): Promise<void> {
  await signInWithEmailAndPassword(services().auth, email.trim().toLowerCase(), password)
}

export async function logoutUser(): Promise<void> {
  const ready = firebaseServices()
  if (ready) await signOut(ready.auth)
}

export function watchAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(services().auth, callback)
}

/**
 * Garantiza el documento users/{uid} al iniciar sesión:
 * - Superadministrador: se crea o corrige con role 'superadmin' y 'approved'.
 * - Otro usuario sin documento (p. ej. falló la escritura al registrarse): se
 *   crea como 'user' / 'pending'. Nunca se cambia el estado de uno existente.
 */
export async function ensureUserProfile(user: User): Promise<void> {
  const { db } = services()
  const ref = doc(db, USERS, user.uid)
  const snapshot = await getDoc(ref)
  const email = (user.email ?? '').toLowerCase()

  if (isSuperadminEmail(email)) {
    const data = snapshot.exists() ? snapshot.data() : null
    if (data?.role === 'superadmin' && data.status === 'approved') return
    await setDoc(
      ref,
      {
        email,
        role: 'superadmin',
        status: 'approved',
        ...(data?.fullName ? {} : { fullName: user.displayName ?? 'Superadministrador' }),
        ...(data?.createdAt ? {} : { createdAt: serverTimestamp() }),
      },
      { merge: true },
    )
    return
  }

  if (!snapshot.exists()) {
    await setDoc(ref, {
      fullName: user.displayName ?? '',
      email,
      role: 'user',
      status: 'pending',
      createdAt: serverTimestamp(),
    })
  }
}

/** Perfil propio en tiempo real (la aprobación se refleja sin recargar). */
export function watchUserProfile(
  uid: string,
  onChange: (profile: UserProfile | null) => void,
  onError: (error: Error) => void,
): () => void {
  return onSnapshot(
    doc(services().db, USERS, uid),
    (snapshot) => onChange(snapshot.exists() ? toProfile(snapshot.id, snapshot.data()) : null),
    onError,
  )
}

/** Todos los usuarios (solo el Superadministrador tiene permiso de leerlos). */
export function watchAllUsers(
  onChange: (users: UserProfile[]) => void,
  onError: (error: Error) => void,
): () => void {
  return onSnapshot(
    collection(services().db, USERS),
    (snapshot) => {
      const users = snapshot.docs.map((item) => toProfile(item.id, item.data()))
      // Pendientes primero; luego, los más recientes.
      const rank: Record<UserStatus, number> = { pending: 0, approved: 1, revoked: 2 }
      users.sort(
        (a, b) =>
          rank[a.status] - rank[b.status] ||
          (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
      )
      onChange(users)
    },
    onError,
  )
}

export async function setUserStatus(uid: string, status: Extract<UserStatus, 'approved' | 'revoked'>): Promise<void> {
  await updateDoc(doc(services().db, USERS, uid), { status })
}

/** Mensaje en español para los errores de Firebase. */
export function authErrorMessage(error: unknown): string {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
  switch (code) {
    case 'auth/invalid-email':
      return 'El correo no es válido.'
    case 'auth/missing-password':
      return 'Escribe tu contraseña.'
    case 'auth/weak-password':
      return 'La contraseña debe tener al menos 6 caracteres.'
    case 'auth/email-already-in-use':
      return 'Ya existe una cuenta con ese correo. Inicia sesión.'
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Correo o contraseña incorrectos.'
    case 'auth/too-many-requests':
      return 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'
    case 'auth/network-request-failed':
      return 'Sin conexión con Firebase. Revisa tu internet.'
    case 'auth/operation-not-allowed':
      return 'El acceso con correo y contraseña no está habilitado en Firebase.'
    case 'permission-denied':
      return 'Firebase rechazó la operación (permisos de Firestore).'
    default:
      return 'No se pudo completar la operación. Inténtalo de nuevo.'
  }
}
