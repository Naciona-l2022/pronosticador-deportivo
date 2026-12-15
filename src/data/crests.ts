import { normalizeText } from '../utils/format'

/**
 * Identidad visual de equipos y torneos.
 *
 * - TEAM_COLORS: colores institucionales aproximados para el respaldo con
 *   iniciales. Equipos sin entrada reciben un tono neutro estable.
 * - CREST_IMAGES: URLs de escudos con licencia de uso. Está vacío a propósito:
 *   agrega aquí rutas propias (por ejemplo '/escudos/arsenal.svg' dentro de
 *   public/) o URLs autorizadas. Si una imagen falla, se muestran las iniciales.
 */

/** [fondo, texto] en hexadecimal. */
export type CrestColors = readonly [string, string]

const TEAM_COLORS: Record<string, CrestColors> = {
  // Fútbol
  'real madrid': ['#f1f1ef', '#1d2a5b'],
  barcelona: ['#1d3a8a', '#d6344a'],
  'atletico de madrid': ['#c8202f', '#ffffff'],
  sevilla: ['#f4f4f4', '#c8202f'],
  girona: ['#c8202f', '#ffffff'],
  'real betis': ['#0b8a4b', '#ffffff'],
  arsenal: ['#d71920', '#ffffff'],
  tottenham: ['#f4f4f4', '#132257'],
  'tottenham hotspur': ['#f4f4f4', '#132257'],
  'manchester city': ['#6cabdd', '#1c2c5b'],
  'manchester united': ['#da291c', '#fbe122'],
  liverpool: ['#c8102e', '#f6eb61'],
  chelsea: ['#034694', '#ffffff'],
  brentford: ['#e30613', '#ffffff'],
  'newcastle united': ['#241f20', '#ffffff'],
  bournemouth: ['#b50e12', '#111111'],
  inter: ['#0068a8', '#111111'],
  roma: ['#8e1f2f', '#f0bc42'],
  milan: ['#c8102e', '#111111'],
  juventus: ['#111111', '#ffffff'],
  'bayer leverkusen': ['#e32221', '#111111'],
  stuttgart: ['#f4f4f4', '#e32219'],
  'bayern munich': ['#dc052d', '#ffffff'],
  'borussia dortmund': ['#fde100', '#111111'],
  psg: ['#004170', '#da291c'],
  'paris saint germain': ['#004170', '#da291c'],
  'olympique de marsella': ['#2faee0', '#ffffff'],
  // Baloncesto
  'boston celtics': ['#007a33', '#ffffff'],
  'new york knicks': ['#006bb6', '#f58426'],
  'los angeles lakers': ['#552583', '#fdb927'],
  'golden state warriors': ['#1d428a', '#ffc72c'],
  'denver nuggets': ['#0e2240', '#fec524'],
  'phoenix suns': ['#1d1160', '#e56020'],
  'oklahoma city thunder': ['#007ac1', '#ef3b24'],
  'dallas mavericks': ['#00538c', '#ffffff'],
  'minnesota timberwolves': ['#0c2340', '#78be20'],
  'memphis grizzlies': ['#5d76a9', '#12173f'],
  'philadelphia 76ers': ['#006bb6', '#ed174c'],
  'orlando magic': ['#0077c0', '#ffffff'],
  'milwaukee bucks': ['#00471b', '#eee1c6'],
  'miami heat': ['#98002e', '#f9a01b'],
  'cleveland cavaliers': ['#860038', '#fdbb30'],
  'indiana pacers': ['#002d62', '#fdbb30'],
}

/** Insignias de torneo: [fondo, texto, sigla]. */
const COMPETITION_BADGES: { match: RegExp; colors: CrestColors; label: string }[] = [
  { match: /atp/i, colors: ['#1b3a6b', '#ffffff'], label: 'ATP' },
  { match: /wta/i, colors: ['#5b2a86', '#ffffff'], label: 'WTA' },
  { match: /copa davis|davis cup/i, colors: ['#0f5d3a', '#ffffff'], label: 'DC' },
  { match: /billie jean|bjk/i, colors: ['#7a1f45', '#ffffff'], label: 'BJK' },
  { match: /nba/i, colors: ['#1d428a', '#ffffff'], label: 'NBA' },
  { match: /euroleague/i, colors: ['#e2582a', '#ffffff'], label: 'EL' },
  { match: /premier|epl/i, colors: ['#3d195b', '#ffffff'], label: 'PL' },
  { match: /laliga|la liga/i, colors: ['#ee3d43', '#ffffff'], label: 'LL' },
  { match: /serie a/i, colors: ['#0b5394', '#ffffff'], label: 'SA' },
  { match: /bundesliga/i, colors: ['#d20515', '#ffffff'], label: 'BL' },
  { match: /ligue 1|ligue one/i, colors: ['#1a2b4c', '#dae025'], label: 'L1' },
  { match: /champions/i, colors: ['#0b1f4d', '#ffffff'], label: 'UCL' },
  { match: /mls/i, colors: ['#0b1d39', '#ffffff'], label: 'MLS' },
]

const CREST_IMAGES: Record<string, string> = {}

const STOP_WORDS = new Set(['de', 'del', 'la', 'el', 'fc', 'cf', 'sc', 'afc', 'the', 'vs'])

function key(name: string): string {
  return normalizeText(name).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function hashHue(value: string): number {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0
  }
  return Math.abs(hash) % 360
}

/** Colores del equipo o un tono sobrio y estable derivado del nombre. */
export function teamColors(name: string): CrestColors {
  const known = TEAM_COLORS[key(name)]
  if (known) return known
  const hue = hashHue(key(name))
  return [`hsl(${hue} 28% 26%)`, `hsl(${hue} 45% 86%)`]
}

/** Iniciales legibles: "Real Madrid" → "RM", "Arsenal" → "ARS". */
export function teamInitials(name: string, sport?: string): string {
  const words = key(name)
    .split(' ')
    .filter((word) => word && !STOP_WORDS.has(word))
  if (words.length === 0) return '?'
  // En tenis se usa nombre + apellido: "Carlos Alcaraz" → "CA".
  if (sport === 'tenis' || words.length >= 2) {
    return words
      .slice(0, sport === 'tenis' ? 2 : 3)
      .map((word) => word[0])
      .join('')
      .toUpperCase()
  }
  return words[0].slice(0, 3).toUpperCase()
}

export function crestImageFor(name: string): string | null {
  return CREST_IMAGES[key(name)] ?? null
}

export function competitionBadge(competition: string): { colors: CrestColors; label: string } {
  const found = COMPETITION_BADGES.find((badge) => badge.match.test(competition))
  if (found) return { colors: found.colors, label: found.label }
  return {
    colors: teamColors(competition),
    label: teamInitials(competition).slice(0, 3),
  }
}
