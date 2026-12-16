import type { ParleyLeg, Sport } from '../types'
import { normalizeText } from './format'

/**
 * Jerarquía fija de competiciones para "Parleys del día" y "Armar parley":
 * - 0 · prioritaria: la lista fija PRIORITY_COMPETITIONS (LaLiga, Premier
 *   League, Bundesliga, Serie A, Liga BetPlay, Copa Colombia, Copa del Rey,
 *   EFL Cup, Copa de Italia y NBA), en ese orden.
 * - 1 · otras principales: Champions/Europa/Conference, Ligue 1,
 *   Libertadores, Mundial y selecciones, otras copas, EuroLeague, ATP/WTA o
 *   un club grande fuera de la lista.
 * - 2 · resto de ligas de primera y segunda división.
 * - 3 · menor: juveniles (U19/U20/U21/U23), reservas, filiales, divisiones
 *   inferiores, G League, Challenger/ITF. Solo como último respaldo.
 */
export type CompetitionTier = 0 | 1 | 2 | 3

type LegLike = Pick<ParleyLeg, 'sport' | 'ligaKey' | 'competition' | 'event'>

interface PriorityCompetition {
  /** Nombre visible. */
  label: string
  sport: Sport
  /** Claves de The Odds API o de la agenda (ESPN) de esta competición. */
  keys: string[]
  /** Nombre de la liga (sin país), ya normalizado. */
  name: RegExp
  /** País aceptado si el feed lo indica ("La Liga · Spain"). */
  country?: RegExp
  /** Variantes que NO son la competición principal (segunda división, etc.). */
  exclude?: RegExp
}

/** Lista fija, en orden de prioridad. */
export const PRIORITY_COMPETITIONS: PriorityCompetition[] = [
  { label: 'LaLiga', sport: 'futbol', keys: ['soccer_spain_la_liga'], name: /\bla ?liga\b/, country: /spain|espana/, exclude: /\b2\b|hypermotion|smartbank|segunda/ },
  { label: 'Premier League', sport: 'futbol', keys: ['soccer_epl'], name: /\b(premier league|epl)\b/, country: /england|inglaterra/, exclude: /\b2\b/ },
  { label: 'Bundesliga', sport: 'futbol', keys: ['soccer_germany_bundesliga'], name: /\bbundesliga\b/, country: /germany|alemania/, exclude: /\b2\b/ },
  { label: 'Serie A', sport: 'futbol', keys: ['soccer_italy_serie_a'], name: /\bserie a\b/, country: /italy|italia/ },
  { label: 'Liga BetPlay', sport: 'futbol', keys: ['espn:col.1', 'soccer_colombia_primera_a'], name: /\b(liga betplay|betplay dimayor|liga dimayor|primera a)\b/, country: /colombia/ },
  { label: 'Copa Colombia', sport: 'futbol', keys: ['espn:col.copa'], name: /\b(copa colombia|copa betplay)\b/, country: /colombia/ },
  { label: 'Copa del Rey', sport: 'futbol', keys: ['soccer_spain_copa_del_rey'], name: /\bcopa del rey\b/, country: /spain|espana/ },
  { label: 'EFL Cup', sport: 'futbol', keys: ['soccer_england_efl_cup'], name: /\b(efl cup|carabao cup|league cup)\b/, country: /england|inglaterra/ },
  { label: 'Copa de Italia', sport: 'futbol', keys: ['soccer_italy_coppa_italia'], name: /\b(coppa italia|copa (de )?italia)\b/, country: /italy|italia/ },
  { label: 'NBA', sport: 'baloncesto', keys: ['basketball_nba'], name: /^nba\b/ },
]

/** Otras competiciones principales (segundo escalón). */
const MAJOR_KEYS = new Set([
  'soccer_france_ligue_one',
  'soccer_uefa_champs_league',
  'soccer_uefa_europa_league',
  'soccer_uefa_europa_conference_league',
  'soccer_uefa_nations_league',
  'soccer_uefa_european_championship',
  'soccer_fifa_world_cup',
  'soccer_fifa_club_world_cup',
  'soccer_conmebol_copa_america',
  'soccer_conmebol_copa_libertadores',
  'soccer_conmebol_copa_sudamericana',
  'soccer_fa_cup',
  'soccer_germany_dfb_pokal',
  'soccer_france_coupe_de_france',
  'basketball_euroleague',
])
const MAJOR_KEY_PREFIXES = ['soccer_fifa_world_cup_qualifiers', 'tennis_atp', 'tennis_wta']
const MAJOR_NAME =
  /\b(ligue 1|champions league|europa league|conference league|nations league|world cup|mundial|copa america|euro 20\d\d|eurocopa|libertadores|sudamericana|club world cup|fa cup|dfb pokal|coupe de france|euroleague|atp|wta)\b/

/** Países que reutilizan nombres de ligas top (Premier League de Rusia, etc.). */
const OTHER_COUNTRY =
  /\b(austria|austrian|russia|russian|scotland|scottish|egypt|egyptian|ukraine|ukrainian|brazil|brasil|ecuador|kazakhstan|bosnia|kenya|ghana|ethiopia|malta|belarus|armenia|wales|welsh|northern ireland|nigeria|tanzania|uganda|zambia|jamaica|bangladesh|india|hong kong|singapore|lebanon|syria|iraq|kuwait|bahrain|qatar|uae|jordan|oman|azerbaijan|georgia|moldova|kyrgyz|tajik|myanmar|nicaragua|bolivia|venezuela|peru|china|chinese|israel|ireland|cyprus|iran|nepal|national|segunda|serie b|ligue 2|ii)\b/

/** Fútbol femenino: no entra en la lista prioritaria (queda como liga normal). */
const WOMEN = /\b(women|womens|femenin[oa]|feminine|frauen|femminile|wsl|nwsl|liga f)\b/

/** Juveniles, reservas, filiales y divisiones inferiores. */
const MINOR =
  /(\bu ?(1[5-9]|2[0-3])\b|\bsub ?(1[5-9]|2[0-3])\b|\bunder ?(1[5-9]|2[0-3])\b|\byouth\b|\bjuvenil|\breserv|\bprimavera\b|\bacademy\b|\bb team\b|\bii\b|\bamateur|\bregional|\bnext pro\b|\bg league\b|\bchallenger\b|\bitf\b|\bfutures\b|\bleague (one|two)\b|\bnational league\b|\b3\. liga\b|\bserie c\b|\bserie d\b|\bprimera rfef\b|\bsegunda (rfef|federacion)\b|\btercera\b|\bregionalliga\b|\bnational 2\b|\bdivision 3\b|\bpremier league 2\b)/

/** Clubes grandes: suben al segundo escalón fuera de la lista (no juveniles). */
const BIG_CLUBS = [
  'manchester city', 'man city', 'manchester united', 'man united', 'liverpool', 'arsenal', 'chelsea',
  'tottenham', 'newcastle', 'aston villa', 'real madrid', 'barcelona', 'atletico madrid', 'atletico de madrid',
  'bayern', 'borussia dortmund', 'dortmund', 'bayer leverkusen', 'paris saint germain', 'paris sg', 'psg',
  'juventus', 'inter milan', 'internazionale', 'ac milan', 'milan', 'napoli', 'as roma', 'roma', 'benfica', 'fc porto',
  'porto', 'sporting cp', 'ajax', 'psv', 'feyenoord', 'boca juniors', 'river plate', 'flamengo', 'palmeiras',
  'atletico nacional', 'millonarios', 'america de cali', 'junior', 'celtic',
]
const BIG_CLUB_PATTERN = new RegExp(`\\b(${BIG_CLUBS.map((club) => club.replace(/ /g, '\\s+')).join('|')})\\b`)

function plain(value: string | undefined | null): string {
  return normalizeText(value ?? '').replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Separa "La Liga · Spain" o "La Liga Spain" (Odds API) en liga y país. */
function splitCompetition(competition: string): { league: string; country: string } {
  const [league, country = ''] = plain(competition).split(/\s*·\s*/)
  return { league, country }
}

/**
 * Posición en la lista fija (0 = LaLiga … 9 = NBA), o -1 si la competición no
 * está en la lista. Se reconoce por la clave del feed o por el nombre.
 */
export function priorityRank(leg: LegLike): number {
  const key = leg.ligaKey ?? ''
  const byKey = PRIORITY_COMPETITIONS.findIndex((entry) => entry.keys.includes(key))
  if (byKey >= 0) return byKey
  const full = plain(leg.competition)
  if (WOMEN.test(full)) return -1
  const { league, country } = splitCompetition(leg.competition)
  return PRIORITY_COMPETITIONS.findIndex(
    (entry) =>
      entry.sport === leg.sport &&
      entry.name.test(league) &&
      !(entry.exclude?.test(full) ?? false) &&
      (country ? (entry.country?.test(country) ?? true) : !OTHER_COUNTRY.test(full)) &&
      // "Primera A" sin país no basta: puede ser de otro país.
      (entry.label !== 'Liga BetPlay' || /betplay|dimayor/.test(full) || /colombia/.test(full)),
  )
}

function isMajor(leg: LegLike): boolean {
  const key = leg.ligaKey ?? ''
  if (MAJOR_KEYS.has(key) || MAJOR_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) return true
  const name = plain(leg.competition)
  if (MAJOR_NAME.test(name) && !OTHER_COUNTRY.test(name) && !WOMEN.test(name)) return true
  return leg.sport === 'futbol' && BIG_CLUB_PATTERN.test(plain(leg.event))
}

/** Caché por objeto: el generador evalúa la misma pata miles de veces. */
const tierCache = new WeakMap<object, CompetitionTier>()

export function competitionTier(leg: LegLike): CompetitionTier {
  const cached = tierCache.get(leg)
  if (cached !== undefined) return cached
  const tier = computeTier(leg)
  tierCache.set(leg, tier)
  return tier
}

/**
 * Equipo juvenil o filial por su nombre: "Milan U20", "Club Brugge II",
 * "Jong Ajax", "Real Madrid Castilla", "Barcelona Atlètic", "Bayern II",
 * "Sevilla B", "Inter Primavera", "Chelsea Reserves".
 */
const YOUTH_TEAM =
  /(\bu ?(1[5-9]|2[0-3])\b|\bsub ?(1[5-9]|2[0-3])\b|\bii\b|\biii\b|\bprimavera\b|\breserves?\b|\breservas?\b|\bjong\b|\bcastilla\b|\batletic\b|\byouth\b|\bjuvenil\b|\bacademy\b|\s(b|c)$)/

/** true si la pata es de una categoría juvenil, reserva o filial. */
export function isYouthOrReserve(leg: Pick<ParleyLeg, 'event' | 'competition' | 'ligaKey'>): boolean {
  const teams = plain(leg.event).split(/\s+(?:vs|v|x|@)\s+/)
  return (
    teams.some((team) => YOUTH_TEAM.test(team.trim())) ||
    MINOR.test(plain(leg.competition)) ||
    MINOR.test(plain(leg.ligaKey))
  )
}

function computeTier(leg: LegLike): CompetitionTier {
  if (isYouthOrReserve(leg) || MINOR.test(plain(leg.event))) return 3
  if (priorityRank(leg) >= 0) return 0
  return isMajor(leg) ? 1 : 2
}

/**
 * Clave de orden: lista fija primero (en su orden), luego otras principales,
 * el resto y al final las menores. Menor = antes.
 */
export function prioritySortKey(leg: LegLike): number {
  const tier = competitionTier(leg)
  return tier === 0 ? priorityRank(leg) : PRIORITY_COMPETITIONS.length + tier
}

/** "LaLiga, Premier League, … y NBA" para textos de la interfaz. */
export const PRIORITY_LABEL = `${PRIORITY_COMPETITIONS.slice(0, -1)
  .map((entry) => entry.label)
  .join(', ')} y ${PRIORITY_COMPETITIONS.at(-1)?.label}`

/** Las 30 franquicias de la NBA, por su apodo (único entre ellas). */
const NBA_FRANCHISE =
  /\b(celtics|nets|knicks|76ers|sixers|raptors|bulls|cavaliers|cavs|pistons|pacers|bucks|hawks|hornets|heat|magic|wizards|nuggets|timberwolves|wolves|thunder|trail blazers|blazers|jazz|warriors|clippers|lakers|suns|kings|mavericks|mavs|rockets|grizzlies|pelicans|spurs)$/
/** Competiciones con equipos o nombres parecidos que NO son la NBA. */
const NOT_NBA = /\b(wnba|g league|gleague|summer league|nbl|ncaa|college|women|femenin)/

/**
 * true solo para un partido de la NBA: baloncesto, sin ser WNBA / G League /
 * Summer League, y con los dos equipos entre las 30 franquicias. Así un
 * amistoso contra un club europeo o una pata mal etiquetada no entra.
 */
export function isNbaGame(leg: LegLike): boolean {
  if (leg.sport !== 'baloncesto') return false
  if (NOT_NBA.test(plain(leg.competition)) || NOT_NBA.test(plain(leg.ligaKey))) return false
  const teams = plain(leg.event).split(/\s+(?:vs|v|x|@|at)\s+/)
  return teams.length === 2 && teams.every((team) => NBA_FRANCHISE.test(team.trim()))
}

/**
 * Partidos de agenda (sin cuota de la API) que pueden entrar al generador con
 * cuota estimada: la lista prioritaria de fútbol y, en baloncesto, solo NBA.
 */
export function agendaTierAllowed(leg: LegLike): boolean {
  if (leg.sport === 'baloncesto') return isNbaGame(leg)
  return competitionTier(leg) === 0
}
