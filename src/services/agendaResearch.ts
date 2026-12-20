import type { ParleyLeg } from '../types'
import { researchPick, scoredOptionsFor, tightReasonFor, withResearch, type ScoredLeg } from '../utils/autoParley'
import { prioritySortKey } from '../utils/competitionPriority'
import { normalizeText } from '../utils/format'
import { matchKeyOf } from '../utils/matchKey'
import { RESEARCH_MARKETS, type MatchResearch, type TightReason } from '../utils/matchResearch'
import { refFromLeg, type MatchRef } from './matchDetailService'
import { loadResearch } from './researchService'

/**
 * Investigación de los partidos de agenda (sin cuota de la API) antes de
 * generar los parleys del día. En lugar del "Gana ML" con cuota genérica
 * (2.20 / 3.20) en todos los partidos:
 *
 * - Partido investigado y claro: el pick con más respaldo, alternativas de
 *   otros mercados y el ganador de cada equipo con cuota estimada por datos.
 * - Partido investigado y PAREJO (ningún lado llega al 55%, empates
 *   frecuentes o rachas irregulares): sin "Gana ML"; doble oportunidad,
 *   ambos marcan y más/menos goles.
 * - Partido sin datos (fútbol): la cuota de referencia 2.20 / 3.20 ya es un
 *   cruce parejo, así que se suman doble oportunidad, goles y ambos marcan
 *   de referencia (modelo base), siempre como "Cuota estimada · editable".
 *
 * Nunca bloquea: lo que no responde a tiempo sigue con su referencia. Solo
 * se investigan los `limit` partidos más prioritarios.
 */

/** Mercados alternativos al pick (fútbol). */
const ALTERNATIVE_MARKETS = new Set(['Gana o Empata', 'Ambos Marcan', 'Goles'])

function asAgenda(leg: ParleyLeg, base: ParleyLeg): ParleyLeg {
  // Mismo origen visible que la pata de agenda (escudos, liga, fuente).
  return {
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
  }
}

/** Mejor opción de un mercado distinto a los ya elegidos, dentro de un rango de probabilidad. */
function alternative(scored: ScoredLeg[], used: Set<string>, min: number, max: number): ScoredLeg | null {
  return (
    scored
      .filter((item): item is { leg: ParleyLeg; probability: number } => item.probability !== null)
      .filter(({ leg }) => ALTERNATIVE_MARKETS.has(leg.market) && !used.has(leg.market))
      .filter(({ leg }) => leg.market !== 'Goles' || /de (1|2)\.5$/.test(leg.line))
      .filter(({ probability }) => probability >= min && probability <= max)
      .sort((a, b) => b.probability - a.probability)[0] ?? null
  )
}

/** Patas de un partido según la investigación (o el modelo base si no hay datos). */
export function agendaMarketLegs(
  ref: MatchRef,
  base: ParleyLeg,
  selections: ParleyLeg[],
  research: MatchResearch | null,
): { legs: ParleyLeg[]; tight: TightReason } {
  const scored = scoredOptionsFor(ref, selections, null, research).filter(({ leg }) => !leg.esDatoReal && leg.odds > 1)
  const tight = tightReasonFor(scored, ref, research)
  const probabilityOf = (leg: ParleyLeg) => scored.find((item) => item.leg.id === leg.id)?.probability ?? null
  const picked: ParleyLeg[] = []
  const used = new Set<string>()
  const add = (leg: ParleyLeg | null) => {
    if (!leg || picked.some((item) => item.id === leg.id)) return
    picked.push(leg)
    used.add(leg.market)
  }
  if (research) add(researchPick(scored, research, { tight: tight !== null }))
  // Alternativas: una probable (52%–85%) y otra de más cuota (38%–60%) para los niveles de riesgo.
  add(alternative(scored, used, 0.52, 0.85)?.leg ?? null)
  add(alternative(scored, used, 0.38, 0.6)?.leg ?? null)
  if (!tight && research) {
    // Partido claro: también el ganador de cada equipo (cuota estimada con datos).
    for (const { leg } of scored) {
      if (leg.market === 'Gana' && normalizeText(leg.selection) !== 'empate') add(leg)
    }
  }
  const legs = picked
    .filter((leg) => RESEARCH_MARKETS.has(leg.market))
    .map((leg) => asAgenda(tight && research ? withResearch(leg, probabilityOf(leg), research, tight) : leg, base))
  return { legs, tight }
}

export async function researchAgendaSelections(
  agendaLegs: ParleyLeg[],
  selections: ParleyLeg[],
  options: {
    limit?: number
    timeoutMs?: number
    load?: (ref: MatchRef) => Promise<MatchResearch | null>
  } = {},
): Promise<{ legs: ParleyLeg[]; researched: number; tight: number }> {
  const { limit = 16, timeoutMs = 5000 } = options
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
  const results = new Map(
    await Promise.all(
      chosen.map(([key, group]) =>
        Promise.race([load(group.ref).catch(() => null), timeout]).then((research) => [key, research] as const),
      ),
    ),
  )

  const replaced = new Map<string, ParleyLeg[]>()
  const extra = new Map<string, ParleyLeg[]>()
  let researched = 0
  let tightCount = 0
  for (const [key, group] of groups) {
    const research = results.get(key) ?? null
    if (research) {
      const { legs, tight } = agendaMarketLegs(group.ref, group.legs[0], selections, research)
      if (legs.length === 0) continue
      replaced.set(key, legs)
      researched += 1
      if (tight) tightCount += 1
    } else if (group.ref.sport === 'futbol') {
      // Sin datos: se conservan las patas de referencia y se suman otros mercados.
      const { legs, tight } = agendaMarketLegs(group.ref, group.legs[0], selections, null)
      if (legs.length > 0) extra.set(key, legs)
      if (tight) tightCount += 1
    }
  }

  const output: ParleyLeg[] = []
  const emitted = new Set<string>()
  for (const leg of agendaLegs) {
    const ref = leg.sport === 'tenis' ? null : refFromLeg(leg)
    const key = ref ? matchKeyOf(ref) : null
    const replacement = key ? replaced.get(key) : undefined
    if (!replacement) {
      output.push(leg)
      const more = key ? extra.get(key) : undefined
      if (key && more && !emitted.has(key)) {
        emitted.add(key)
        output.push(...more.filter((item) => !output.some((existing) => existing.id === item.id)))
      }
      continue
    }
    if (key && !emitted.has(key)) {
      emitted.add(key)
      output.push(...replacement)
    }
  }
  return { legs: output, researched, tight: tightCount }
}
