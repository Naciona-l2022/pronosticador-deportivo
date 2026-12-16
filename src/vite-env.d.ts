/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Endpoint propio que devuelve selecciones deportivas (opcional). Vacío o con
   * la URL de The Odds API, las cuotas se piden al Worker (/api/odds).
   */
  readonly VITE_SPORTS_API_URL?: string
  /** Base del intermediario de cuotas. Por defecto "/api/odds"; "off" lo desactiva. */
  readonly VITE_ODDS_PROXY_URL?: string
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
