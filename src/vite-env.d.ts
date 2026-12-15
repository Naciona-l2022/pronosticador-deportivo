/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Clave de la API deportiva. Nunca se debe exponer en el cliente como secreto. */
  readonly VITE_SPORTS_API_KEY?: string
  /** Endpoint HTTP que devuelve las selecciones deportivas. */
  readonly VITE_SPORTS_API_URL?: string
  /** Clave de TheSportsDB para escudos. Por defecto, la gratuita "123". */
  readonly VITE_THESPORTSDB_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
