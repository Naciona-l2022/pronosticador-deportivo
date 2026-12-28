export type Sport = 'futbol' | 'baloncesto' | 'tenis'

export type RiskLevel = 'moderada' | 'riesgo' | 'super_riesgo'

export type ParleyResultStatus = 'pendiente' | 'ganado' | 'perdido'

/** Estado de una pata marcado a mano (Nula = push: cuota 1.00). */
export type LegManualStatus = 'ganada' | 'perdida' | 'nula'

export type Market =
  | 'Gana'
  | 'Gana o Empata'
  | 'Ambos Marcan'
  | 'Goles'
  | 'Tiros de Esquina'
  | 'Amarillas'
  | 'Tiro al Arco de Jugador'
  | 'Atajadas del Arquero'
  // Mercados de la ficha del partido (Predicciones / Cuotas).
  | 'Sin empate'
  | 'Ganador 1er tiempo'
  | 'Descanso/Final'
  | 'Marcador exacto'
  | 'Marca primero'
  | 'Puntos totales'
  | 'Hándicap'

/** Origen visible de una selección o propuesta. */
export type DataSourceLabel = 'API deportiva' | 'Simulado / Respaldo' | 'Cuota manual' | 'Cuota estimada'

/**
 * Proveedor de una cuota real: The Odds API (principal), API-Sports (respaldo)
 * o DraftKings publicada por ESPN en la ficha del partido.
 */
export type OddsProviderLabel = 'The Odds API' | 'API-Sports' | 'DraftKings (ESPN)'

/** Resultado corto de un encuentro: victoria, empate o derrota. */
export type FormResult = 'V' | 'E' | 'D'

/** Ficha de investigación estadística de una selección. */
export interface LegResearch {
  /** Últimos 5 resultados del equipo o jugador, del más antiguo al más reciente. */
  racha: FormResult[]
  /** Promedio o dato clave del mercado elegido. */
  promedioClave: {
    etiqueta: string
    valor: string
  }
  /** Condición de local/visitante, descanso, superficie o sede. */
  contexto: string
  /** Lectura corta de por qué la selección tiene valor. */
  conclusion: string
  /**
   * Investigación previa con datos REALES (ESPN / API-Sports). Sin este
   * campo, la ficha es la de demostración de los datos de respaldo.
   */
  real?: boolean
  /** Fuentes consultadas ("ESPN", "ESPN + API-Sports"). */
  fuente?: string
  /** Probabilidad estimada de la selección con la investigación (0–1). */
  probabilidad?: number | null
  /** Pick en palabras ("Más de 2.5 goles", "Arsenal o empate"). */
  pick?: string
  /** Datos de cada equipo. */
  equipos?: {
    local: ResearchTeamLine
    visitante: ResearchTeamLine
  }
  /** Resumen de los enfrentamientos directos, si la fuente los entrega. */
  h2h?: string | null
  /** Tendencias (Más/Menos, Ambos Marcan…) con su frecuencia. */
  tendencias?: { etiqueta: string; valor: string }[]
  /** Cuándo se consultaron los datos (ISO). */
  actualizado?: string
  /** Si el cruce es parejo o difícil: el motivo (no se fuerza "Gana ML"). */
  parejo?: string | null
}

/** Línea de un equipo en la ficha de investigación. */
export interface ResearchTeamLine {
  nombre: string
  racha: FormResult[]
  /** Promedio de goles / puntos a favor y en contra (null si no hay dato). */
  golesFavor: number | null
  golesContra: number | null
  /** Puesto en la tabla. */
  puesto: number | null
  /** % de victorias de la temporada (0–1), si la fuente lo da. */
  victorias: number | null
}

/**
 * Consenso de mercado calculado solo a partir de las cuotas reales de las casas.
 * No contiene estadísticas de partido: todo se deriva de precios publicados.
 */
export interface MarketConsensus {
  /** Casas de apuestas que publican esta selección. */
  casas: number
  /** Cuota mediana entre casas (es la cuota usada en el parley). */
  cuotaMediana: number
  /** Cuota más alta disponible. */
  mejorCuota: number
  /** Cuota más baja disponible. */
  peorCuota: number
  /** Rango entre la mejor y la peor cuota, en % de la mediana. */
  dispersion: number
  /** Cuánto paga la mejor cuota por encima de la mediana, en %. */
  ventajaMejorCuota: number
  /** Margen de las casas con las cuotas medianas del mercado, en %. */
  margenMercado: number | null
  /** Probabilidad implícita una vez descontado el margen, en %. */
  probabilidadSinMargen: number | null
}

export interface ParleyLeg {
  /** Identificador único de la selección dentro del parley. */
  id: string
  sport: Sport
  /** Torneo o liga del evento. */
  competition: string
  /** Partido o encuentro, con el formato "Local vs Visitante". */
  event: string
  market: Market
  /** Línea o condición del mercado (ML, 1X, Más de 2.5, +9.5...). */
  line: string
  /** Equipo, jugador o resultado sobre el que se apuesta. */
  selection: string
  /** Cuota individual de la selección. */
  odds: number
  /** Nota corta de investigación sobre esta selección. */
  note?: string
  /**
   * Ficha estadística desplegable de la selección.
   * Es null cuando la fuente solo entrega cuotas: nunca se inventan estadísticas.
   */
  investigacion: LegResearch | null
  /**
   * Partido real de la agenda enviado sin cuota conocida: la cuota la escribe
   * el usuario en el constructor (no se inventa). Nunca es esDatoReal.
   */
  cuotaManual?: boolean
  /**
   * La cuota es una referencia estimada (no viene de la API) que el usuario
   * puede editar. Siempre va con cuotaManual y nunca es esDatoReal.
   */
  cuotaEstimada?: boolean
  /**
   * Estado marcado a mano cuando ningún feed confirma el resultado (429,
   * demora o mercado sin estadísticas): manda sobre la liquidación automática.
   */
  estadoManual?: LegManualStatus
  /** Fecha ISO de la marca manual. */
  estadoManualAt?: string
  /** Fuente de la agenda de un partido sin cuota de la API (p. ej. 'ESPN'). */
  origenAgenda?: string
  /**
   * Cuota real de la API, pero tomada de la copia guardada (sin créditos o
   * sin respuesta de la API): puede haber cambiado en la casa de apuestas.
   */
  cuotaEnCache?: boolean
  /** Cuándo se guardó esa cuota (ISO), si viene de la copia guardada. */
  cuotaGuardadaEn?: string
  /** Proveedor de la cuota real (solo en patas de la API). */
  proveedor?: OddsProviderLabel
  /** ID del evento en la fuente (The Odds API) para buscar su resultado final. */
  eventoId?: string
  /** Clave de la liga en la fuente (p. ej. soccer_epl) para consultar marcadores. */
  ligaKey?: string
  /** Hora de inicio real (ISO) entregada por la API. Los datos de respaldo no la tienen. */
  inicio?: string
  /** URLs de escudos/insignias si la fuente las entrega. */
  escudos?: { local?: string; visitante?: string }
  /** Métricas derivadas de las cuotas reales. Solo existe en datos en vivo. */
  consenso?: MarketConsensus | null
  /** Indica si la selección y sus estadísticas vienen de la API deportiva. */
  esDatoReal: boolean
  /** Etiqueta explícita de la fuente de datos. */
  fuenteDato: DataSourceLabel
}

export interface Parley {
  id: string
  title: string
  /** Deportes involucrados. Un parley mixto puede tener más de uno. */
  sports: Sport[]
  legs: ParleyLeg[]
  /** Nivel de confianza del análisis, de 0 a 100. */
  confidence: number
  /** Lectura rápida del parley. */
  analysis: string
  /** Hallazgos de investigación que sustentan el parley. */
  research: string[]
  /** Indica si el ticket fue creado desde el simulador. */
  custom?: boolean
  /** Indica si el ticket fue generado automáticamente a partir de selecciones. */
  generated?: boolean
  /**
   * Día de la jornada (YYYY-MM-DD, hora de Colombia): el del primer partido o,
   * sin horarios, el de creación. Se fija al crear el parley y no se cambia.
   */
  fecha?: string
  /** Momento de creación (ISO). */
  creadoEn?: string
  /** Nivel asignado por la cuota total al guardar (entre tramos, el más cercano). */
  nivel?: RiskLevel
}

/** Registro persistido del resultado de un parley. */
export interface ParleyResultRecord {
  status: Exclude<ParleyResultStatus, 'pendiente'>
  /** Monto jugado en COP al momento de registrar el resultado. */
  stake: number
  /** Retorno total si se ganó; 0 si se perdió. */
  payout: number
  /** Ganancia neta si se ganó; -stake si se perdió. */
  profit: number
  /** Fecha ISO del último cambio de estado. */
  updatedAt: string
  /** 'auto' si se liquidó con resultados finalizados; 'manual' (o ausente) si lo marcó el usuario. */
  origen?: 'manual' | 'auto'
  /** Explicación corta de la liquidación automática (p. ej. qué pata falló). */
  detalle?: string
}

export type SportFilter = 'todos' | Sport
export type RiskFilter = 'todos' | RiskLevel

export interface ParleyFilters {
  sport: SportFilter
  risk: RiskFilter
  query: string
}
