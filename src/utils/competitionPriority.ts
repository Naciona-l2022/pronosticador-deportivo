import type { ParleyLeg } from '../types'
import { normalizeText } from './format'

/**
 * Prioridad de una selección según su competición y sus equipos:
 * - 0 · principal: ligas top europeas, torneos continentales, copas
 *   nacionales principales, selecciones, NBA/EuroLeague, ATP/WTA, o un club
 *   grande en una competición que no sea juvenil.
 * - 1 · normal: el resto de ligas de primera y segunda división.
 * - 2 · menor: categorías juveniles (U19/U20/U21/U23), reservas, filiales y
 *   divisiones inferiores, Challenger/ITF. Solo se usan como respaldo.
 */
export type CompetitionTier = 0 | 1 | 2

/** Claves de The Odds API de competiciones principales. */
const TOP_KEYS = new Set([
  'soccer_epl',
  'soccer_spain_la_liga',
  'soccer_italy_serie_a',
  'soccer_germany_bundesliga',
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
  'soccer_spain_copa_del_rey',
  'soccer_england_efl_cup',
  'soccer_fa_cup',
  'soccer_italy_coppa_italia',
  'soccer_germany_dfb_pokal',
  'soccer_france_coupe_de_france',
  'basketball_nba',
  'basketball_euroleague',
])

/** Prefijos de clave principales (eliminatorias mundialistas, ATP/WTA). */
const TOP_KEY_PREFIXES = ['soccer_fifa_world_cup_qualifiers', 'tennis_atp', 'tennis_wta']

/** Nombres de competiciones principales (feeds que no traen la clave). */
const TOP_NAME =
  /\b(premier league|epl|la ?liga|serie a|bundesliga|ligue 1|champions league|europa league|conference league|nations league|world cup|mundial|copa america|euro 20\d\d|eurocopa|libertadores|sudamericana|copa del rey|efl cup|carabao cup|league cup|fa cup|coppa italia|dfb[- ]pokal|coupe de france|club world cup|nba|euroleague|atp|wta)\b/

/** Países que reutilizan nombres de ligas top (Premier League de Rusia, etc.). */
const OTHER_COUNTRY =
  /\b(austria|austrian|russia|russian|scotland|scottish|egypt|egyptian|ukraine|ukrainian|brazil|brasil|ecuador|kazakhstan|bosnia|kenya|ghana|ethiopia|malta|belarus|armenia|wales|welsh|northern ireland|nigeria|tanzania|uganda|zambia|jamaica|bangladesh|india|hong kong|singapore|lebanon|syria|iraq|kuwait|bahrain|qatar|uae|jordan|oman|azerbaijan|georgia|moldova|kyrgyz|tajik|myanmar|nicaragua|bolivia|venezuela|peru|china|chinese|national|2\.|segunda|serie b|ligue 2|ii)\b/

/** Juveniles, reservas, filiales y divisiones inferiores. */
const MINOR =
  /(\bu-?(1[5-9]|2[0-3])\b|\bsub-?(1[5-9]|2[0-3])\b|\bunder[ -]?(1[5-9]|2[0-3])\b|\byouth\b|\bjuvenil|\breserv|\bprimavera\b|\bacademy\b|\bb team\b|\bii\b|\bamateur|\bregional|\bnext pro\b|\bchallenger\b|\bitf\b|\bfutures\b|\bleague (one|two)\b|\bnational league\b|\b3\. liga\b|\bserie c\b|\bserie d\b|\bprimera rfef\b|\bsegunda (rfef|federacion)\b|\btercera\b|\bregionalliga\b|\bnational 2\b|\bdivision 3\b)/

/** Clubes grandes: suben a principal aunque jueguen una copa o liga menor (no juvenil). */
const BIG_CLUBS = [
  'manchester city', 'man city', 'manchester united', 'man united', 'liverpool', 'arsenal', 'chelsea',
  'tottenham', 'newcastle', 'aston villa', 'real madrid', 'barcelona', 'atletico madrid', 'atletico de madrid',
  'bayern', 'borussia dortmund', 'dortmund', 'bayer leverkusen', 'paris saint germain', 'paris sg', 'psg',
  'juventus', 'inter milan', 'internazionale', 'ac milan', 'milan', 'napoli', 'as roma', 'roma', 'benfica', 'fc porto',
  'porto', 'sporting cp', 'ajax', 'psv', 'feyenoord', 'boca juniors', 'river plate', 'flamengo', 'palmeiras',
  'atletico nacional', 'millonarios', 'america de cali', 'celtic',
]
const BIG_CLUB_PATTERN = new RegExp(`\\b(${BIG_CLUBS.map((club) => club.replace(/ /g, '\\s+')).join('|')})\\b`)

function plain(value: string | undefined | null): string {
  return normalizeText(value ?? '').replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ')
}

function isTopCompetition(leg: Pick<ParleyLeg, 'ligaKey' | 'competition'>): boolean {
  const key = leg.ligaKey ?? ''
  if (TOP_KEYS.has(key) || TOP_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) return true
  const name = plain(leg.competition)
  return TOP_NAME.test(name) && !OTHER_COUNTRY.test(name)
}

export function competitionTier(
  leg: Pick<ParleyLeg, 'sport' | 'ligaKey' | 'competition' | 'event'>,
): CompetitionTier {
  const competition = plain(leg.competition)
  const event = plain(leg.event)
  const key = plain(leg.ligaKey)
  if (MINOR.test(competition) || MINOR.test(event) || MINOR.test(key)) return 2
  if (isTopCompetition(leg)) return 0
  if (leg.sport === 'futbol' && BIG_CLUB_PATTERN.test(event)) return 0
  return 1
}

/** Etiqueta corta para textos de la interfaz. */
export const TIER_LABEL: Record<CompetitionTier, string> = {
  0: 'principal',
  1: 'liga normal',
  2: 'liga menor / juvenil',
}
