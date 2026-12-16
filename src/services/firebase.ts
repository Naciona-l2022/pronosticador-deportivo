import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import { getAuth, type Auth } from 'firebase/auth'
import { getFirestore, type Firestore } from 'firebase/firestore'

// Referencias directas: con el objeto completo, Vite incrustaría TODAS las VITE_* en el bundle.
const env = {
  VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
  VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  VITE_FIREBASE_STORAGE_BUCKET: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  VITE_FIREBASE_MESSAGING_SENDER_ID: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
  VITE_SUPERADMIN_EMAIL: import.meta.env.VITE_SUPERADMIN_EMAIL,
}

const config = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
}

/** Variables obligatorias que faltan (para avisarlo en pantalla). */
export const missingFirebaseConfig: string[] = (
  [
    ['VITE_FIREBASE_API_KEY', config.apiKey],
    ['VITE_FIREBASE_AUTH_DOMAIN', config.authDomain],
    ['VITE_FIREBASE_PROJECT_ID', config.projectId],
    ['VITE_FIREBASE_APP_ID', config.appId],
  ] as const
)
  .filter(([, value]) => !value)
  .map(([name]) => name)

/** Correo del Superadministrador, en minúsculas. */
export const SUPERADMIN_EMAIL = (env.VITE_SUPERADMIN_EMAIL ?? '').trim().toLowerCase()

let services: { app: FirebaseApp; auth: Auth; db: Firestore } | null = null

/** Firebase inicializado una sola vez (null si falta configuración). */
export function firebaseServices(): { app: FirebaseApp; auth: Auth; db: Firestore } | null {
  if (missingFirebaseConfig.length > 0) return null
  if (!services) {
    const app = getApps()[0] ?? initializeApp(config)
    services = { app, auth: getAuth(app), db: getFirestore(app) }
  }
  return services
}

export function isSuperadminEmail(email: string | null | undefined): boolean {
  return Boolean(SUPERADMIN_EMAIL && email && email.trim().toLowerCase() === SUPERADMIN_EMAIL)
}
