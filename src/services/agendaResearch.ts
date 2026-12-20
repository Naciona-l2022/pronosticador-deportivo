import type { ParleyLeg } from '../types'
import { researchPick, scoredOptionsFor } from '../utils/autoParley'
import { prioritySortKey } from '../utils/competitionPriority'
import { normalizeText } from '../utils/format'
import { matchKeyOf } from '../utils/matchKey'
import type { MatchResearch } from '../utils/matchResearch'
import { refFromLeg, type MatchRef } from './matchDetailService'
import { loadResearch } from './researchService'

/**
 * Investigación de los partidos de agenda (sin cuota de la API) antes de
 * generar los parleys del día: en lugar del "Gana ML" con cuota genérica
 * (2.20 / 3.20), cada partido investigado aporta
 * - el pick con más respaldo estadístico (Gana, Doble oportunidad, Ambos
 *   Marcan o Más/Menos 1.5 / 2.5), y
 * - el ganador de cada equipo con la cuota estimada por la investigación,
 * todo como "Cuota estimada · editable" y con su ficha de investigación.
 *
 * Los partidos sin datos (o que no responden a tiempo) siguen con su cuota de
 * referencia: la generación nunca se bloquea. Solo se investigan los
 * `limit` partidos más prioritarios para no saturar ESPN / API-Sports.
 */
export async function researchAgendaSelections(
  agendaLegs: ParleyLeg[],
  selections: ParleyLeg[],
  options: {
    limit?: number
    timeoutMs?: number
    load?: (ref: MatchRef) => Promise<MatchResearch | null>
  } = {},
): Promise<{ legs: ParleyLeg[]; researched: number }> {
  const { limit = 12, timeoutMs = 5000 } = options
  const load = options.load ?? ((ref: MatchRef) => loadResearch(ref, { selections }))

  const groups = new Map<string, { ref: MatchRef; legs: ParleyLeg[] }>()
  for (const leg of agendaLegs) {
    const ref = leg.sport === 'tenis' ? null : refFromLeg(leg)
    if (!ref) continue
    const key = matchKeyOf(ref)
    const group = groups.get(key)
    if (group) group.legs.push(leg)
    else groups.set(key, { ref, legs: [leg] })
  }
  const chosen = [...groups.entries()]
    .sort(
      ([, a], [, b]) =>
        prioritySortKey(a.legs[0]) - prioritySortKey(b.legs[0]) || Date.parse(a.ref.start) - Date.parse(b.ref.start),
    )
    .slice(0, limit)

  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))
  const results = await Promise.all(
    chosen.map(([key, group]) =>
      Promise.race([load(group.ref).catch(() => null), timeout]).then((research) => [key, research] as const),
    ),
  )

  const replaced = new Map<string, ParleyLeg[]>()
  for (const [key, research] of results) {
    if (!research) continue
    const group = groups.get(key)
    if (!group) continue
    const base = group.legs[0]
    const scored = scoredOptionsFor(group.ref, selections, null, research).filter(
      ({ leg }) => !leg.esDatoReal && leg.odds > 1,
    )
    const pick = researchPick(scored, research)
    const winners = scored
      .filter(({ leg }) => leg.market === 'Gana' && normalizeText(leg.selection) !== 'empate')
      .map(({ leg }) => leg)
    const legs = [pick, ...winners]
      .filter((leg): leg is ParleyLeg => leg !== null)
      .filter((leg, index, list) => list.findIndex((item) => item.id === leg.id) === index)
      // Mismo origen visible que la pata de agenda (escudos, liga, fuente).
      .map((leg) => ({
        ...leg,
        competition: base.competition,
        ligaKey: base.ligaKey ?? leg.ligaKey,
        escudos: base.escudos ?? leg.escudos,
        origenAgenda: base.origenAgenda,
        eventoId: base.eventoId,
        cuotaManual: true,
        cuotaEstimada: true,
        esDatoReal: false,
        fuenteDato: 'Cuota estimada' as const,
      }))
    if (legs.length > 0) replaced.set(key, legs)
  }

  const output: ParleyLeg[] = []
  const emitted = new Set<string>()
  for (const leg of agendaLegs) {
    const ref = leg.sport === 'tenis' ? null : refFromLeg(leg)
    const key = ref ? matchKeyOf(ref) : null
    const replacement = key ? replaced.get(key) : undefined
    if (!replacement) {
      output.push(leg)
      continue
    }
    if (key && !emitted.has(key)) {
      emitted.add(key)
      output.push(...replacement)
    }
  }
  return { legs: output, researched: replaced.size }
}
