import { normalizeText } from '../utils/format'

/**
 * Escudos reales de equipos.
 *
 * KNOWN_CRESTS: URLs verificadas en TheSportsDB (thesportsdb.com) para los
 * equipos de los datos de respaldo. Cargan al instante, sin consultar la API.
 * Los equipos que no estén aquí se buscan en el navegador (ver crestService).
 */
const KNOWN_CRESTS: Record<string, string> = {
  'ac milan': 'https://r2.thesportsdb.com/images/media/team/badge/wvspur1448806617.png',
  'arsenal': 'https://r2.thesportsdb.com/images/media/team/badge/uyhbfe1612467038.png',
  'aston villa': 'https://r2.thesportsdb.com/images/media/team/badge/uwzw561787679026.png',
  'atlanta hawks': 'https://r2.thesportsdb.com/images/media/team/badge/7o1noy1778226315.png',
  'atletico de madrid': 'https://r2.thesportsdb.com/images/media/team/badge/0ulh3q1719984315.png',
  'barcelona': 'https://r2.thesportsdb.com/images/media/team/badge/wq9sir1639406443.png',
  'bayer leverkusen': 'https://r2.thesportsdb.com/images/media/team/badge/3x9k851726760113.png',
  'bayern munich': 'https://r2.thesportsdb.com/images/media/team/badge/01ogkh1716960412.png',
  'borussia dortmund': 'https://r2.thesportsdb.com/images/media/team/badge/tqo8ge1716960353.png',
  'boston celtics': 'https://r2.thesportsdb.com/images/media/team/badge/4j85bn1667936589.png',
  'brentford': 'https://r2.thesportsdb.com/images/media/team/badge/grv1aw1546453779.png',
  'brighton': 'https://r2.thesportsdb.com/images/media/team/badge/ywypts1448810904.png',
  'celta de vigo': 'https://r2.thesportsdb.com/images/media/team/badge/xfjtku1690436219.png',
  'chicago bulls': 'https://r2.thesportsdb.com/images/media/team/badge/ehq8l31778197349.png',
  'cleveland cavaliers': 'https://r2.thesportsdb.com/images/media/team/badge/pch9ct1778195828.png',
  'dallas mavericks': 'https://r2.thesportsdb.com/images/media/team/badge/s5dx7c1778197536.png',
  'denver nuggets': 'https://r2.thesportsdb.com/images/media/team/badge/s8ch7m1778197814.png',
  'detroit pistons': 'https://r2.thesportsdb.com/images/media/team/badge/lg7qrc1621594751.png',
  'eintracht frankfurt': 'https://r2.thesportsdb.com/images/media/team/badge/rurwpy1473453269.png',
  'everton': 'https://r2.thesportsdb.com/images/media/team/badge/eqayrf1523184794.png',
  'fulham': 'https://r2.thesportsdb.com/images/media/team/badge/xwwvyt1448811086.png',
  'getafe': 'https://r2.thesportsdb.com/images/media/team/badge/eyh2891655594452.png',
  'girona': 'https://r2.thesportsdb.com/images/media/team/badge/kfu7zu1659897499.png',
  'golden state warriors': 'https://r2.thesportsdb.com/images/media/team/badge/xokycb1778197905.png',
  'indiana pacers': 'https://r2.thesportsdb.com/images/media/team/badge/y3lutb1778226511.png',
  'inter': 'https://r2.thesportsdb.com/images/media/team/badge/ryhu6d1617113103.png',
  'la clippers': 'https://r2.thesportsdb.com/images/media/team/badge/3gtb8s1719303125.png',
  'los angeles lakers': 'https://r2.thesportsdb.com/images/media/team/badge/d8uoxw1714254511.png',
  'mallorca': 'https://r2.thesportsdb.com/images/media/team/badge/ssptsx1473503730.png',
  'manchester city': 'https://r2.thesportsdb.com/images/media/team/badge/vwpvry1467462651.png',
  'memphis grizzlies': 'https://r2.thesportsdb.com/images/media/team/badge/v44qp21778197640.png',
  'miami heat': 'https://r2.thesportsdb.com/images/media/team/badge/b9tye31778226616.png',
  'milwaukee bucks': 'https://r2.thesportsdb.com/images/media/team/badge/olhug01621594702.png',
  'minnesota timberwolves': 'https://r2.thesportsdb.com/images/media/team/badge/epenxg1781034811.png',
  'napoli': 'https://r2.thesportsdb.com/images/media/team/badge/l8qyxv1742982541.png',
  'new orleans pelicans': 'https://r2.thesportsdb.com/images/media/team/badge/xoxjsr1778226698.png',
  'new york knicks': 'https://r2.thesportsdb.com/images/media/team/badge/4k8obt1778226764.png',
  'newcastle': 'https://r2.thesportsdb.com/images/media/team/badge/kwaz8w1793219401.png',
  'oklahoma city thunder': 'https://r2.thesportsdb.com/images/media/team/badge/bkhj5p1778199006.png',
  'olympique de marsella': 'https://r2.thesportsdb.com/images/media/team/badge/c6bazh1779212287.png',
  'orlando magic': 'https://r2.thesportsdb.com/images/media/team/badge/j0mpu81778198371.png',
  'osasuna': 'https://r2.thesportsdb.com/images/media/team/badge/rvspvt1473502960.png',
  'philadelphia 76ers': 'https://r2.thesportsdb.com/images/media/team/badge/j6rlbi1778226857.png',
  'phoenix suns': 'https://r2.thesportsdb.com/images/media/team/badge/xfyknc1778198971.png',
  'psg': 'https://r2.thesportsdb.com/images/media/team/badge/rwqrrq1473504808.png',
  'rb leipzig': 'https://r2.thesportsdb.com/images/media/team/badge/zjgapo1594244951.png',
  'real betis': 'https://r2.thesportsdb.com/images/media/team/badge/2oqulv1663245386.png',
  'real madrid': 'https://r2.thesportsdb.com/images/media/team/badge/vwvwrw1473502969.png',
  'real sociedad': 'https://r2.thesportsdb.com/images/media/team/badge/vptvpr1473502986.png',
  'roma': 'https://r2.thesportsdb.com/images/media/team/badge/jwro2s1760820674.png',
  'sacramento kings': 'https://r2.thesportsdb.com/images/media/team/badge/k2buwo1778227426.png',
  'sevilla': 'https://r2.thesportsdb.com/images/media/team/badge/vpsqqx1473502977.png',
  'stuttgart': 'https://r2.thesportsdb.com/images/media/team/badge/yppyux1473454085.png',
  'tottenham': 'https://r2.thesportsdb.com/images/media/team/badge/dfyfhl1604094109.png',
  'villarreal': 'https://r2.thesportsdb.com/images/media/team/badge/vrypqy1473503073.png',
  'wolves': 'https://r2.thesportsdb.com/images/media/team/badge/u9qr031621593327.png',
}

/**
 * Nombres de la app → nombres que usa TheSportsDB. La búsqueda gratuita solo
 * devuelve un resultado, así que los apodos o nombres en español se traducen.
 */
const SEARCH_ALIASES: Record<string, string[]> = {
  inter: ['Inter Milan'],
  psg: ['Paris SG', 'Paris Saint-Germain'],
  'paris saint germain': ['Paris SG', 'Paris Saint-Germain'],
  'olympique de marsella': ['Marseille'],
  'bayern munich': ['Bayern Munich'],
  'atletico de madrid': ['Atletico Madrid'],
  tottenham: ['Tottenham Hotspur'],
  stuttgart: ['VfB Stuttgart'],
  roma: ['AS Roma', 'Roma'],
  newcastle: ['Newcastle United'],
  'la clippers': ['Los Angeles Clippers'],
  brighton: ['Brighton and Hove Albion'],
  wolves: ['Wolverhampton Wanderers'],
  'celta de vigo': ['Celta Vigo'],
}

/** Siglas sobrias de torneo para la agenda. */
const COMPETITION_LABELS: { match: RegExp; label: string }[] = [
  { match: /atp/i, label: 'ATP' },
  { match: /wta/i, label: 'WTA' },
  { match: /copa davis|davis cup/i, label: 'DC' },
  { match: /billie jean|bjk/i, label: 'BJK' },
  { match: /nba/i, label: 'NBA' },
  { match: /euroleague/i, label: 'EL' },
  { match: /premier|epl/i, label: 'PL' },
  { match: /laliga|la liga/i, label: 'LL' },
  { match: /serie a/i, label: 'SA' },
  { match: /bundesliga/i, label: 'BL' },
  { match: /ligue 1|ligue one/i, label: 'L1' },
  { match: /champions/i, label: 'UCL' },
  { match: /mls/i, label: 'MLS' },
]

/** Clave normalizada de un nombre de equipo. */
export function crestKey(name: string): string {
  return normalizeText(name).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function knownCrest(name: string): string | null {
  return KNOWN_CRESTS[crestKey(name)] ?? null
}

/** Nombres a probar en la búsqueda, en orden. */
export function crestSearchNames(name: string): string[] {
  return SEARCH_ALIASES[crestKey(name)] ?? [name]
}

export function competitionLabel(competition: string): string {
  return (
    COMPETITION_LABELS.find((item) => item.match.test(competition))?.label ??
    competition.slice(0, 3).toUpperCase()
  )
}
