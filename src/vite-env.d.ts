/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Clave de la API deportiva. Nunca se debe exponer en el cliente como secreto. */
  readonly VITE_SPORTS_API_KEY?: string
  /** Endpoint HTTP que devuelve las selecciones deportivas. */
  readonly VITE_SPORTS_API_URL?: string
  /** Clave de TheSportsDB para escudos. Por defecto, la gratuita "123". */
  readonly VITE_THESPORTSDB_KEY?: string
  /** Configuración web de Firebase (Auth + Firestore). */
  readonly VITE_FIREBASE_API_KEY?: string
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string
  readonly VITE_FIREBASE_PROJECT_ID?: string
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string
  readonly VITE_FIREBASE_APP_ID?: string
  /** Correo del Superadministrador (aprueba o quita usuarios). */
  readonly VITE_SUPERADMIN_EMAIL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
