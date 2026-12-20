import { refFromLeg, type MatchRef } from '../services/matchDetailService'
import type { Market } from '../types'
import { scoredOptionsFor } from './autoParley'
import { normalizeText } from './format'
import type { MatchResearch } from './matchResearch'
import { SUPPORTED_MARKETS } from './parley'
import type { WindowSelection } from './selectionWindow'

/** Selección del listado: `extra` = otro mercado del partido (no se muestra en "Todos"). */
export interface MarketWindowSelection extends WindowSelection {
  extra?: boolean
}

const LISTED = new Set<Market>(SUPPORTED_MARKETS.filter((market) => market !== 'Gana'))

/**
 * Otros mercados de los partidos de agenda (fútbol, sin cuota de la API):
 * Doble oportunidad, Ambos Marcan, Goles 1.5 / 2.5, Tiros de Esquina,
 * Amarillas, Tiro al Arco de Jugador y Atajadas del Arquero, con cuota
 * estimada editable (modelo con la investigación si ya está en caché, o el
 * modelo base). Así los filtros de mercado de «Armar parley» tienen opciones
 * reales para elegir y no todo es "Gana ML".
 */
export function agendaMarketExtras(
  agenda: WindowSelection[],
  researchFor: (ref: MatchRef) => MatchResearch | null = () => null,
): MarketWindowSelection[] {
  const groups = new Map<string, { ref: MatchRef; items: WindowSelection[] }>()
  for (const item of agenda) {
    const { selection } = item
    if (selection.sport !== 'futbol' || selection.esDatoReal) continue
    const ref = refFromLeg(selection)
    if (!ref) continue
    const key = ref.key
    const group = groups.get(key)
    if (group) group.items.push(item)
    else groups.set(key, { ref, items: [item] })
  }
  const result: MarketWindowSelection[] = []
  for (const { ref, items } of groups.values()) {
    const base = items[0].selection
    const existing = items.map(({ selection }) => selection)
    const options = scoredOptionsFor(ref, [], null, researchFor(ref))
      .map(({ leg }) => leg)
      .filter((leg) => LISTED.has(leg.market) && leg.odds > 1 && !leg.esDatoReal)
      .filter((leg) => leg.market !== 'Goles' || /de (1|2)\.5$/.test(leg.line))
      .filter(
        (leg) =>
          !existing.some(
            (other) =>
              other.market === leg.market && other.line === leg.line && normalizeText(other.selection) === normalizeText(leg.selection),
          ),
      )
    for (const leg of options) {
      result.push({
        started: items[0].started,
        extra: true,
        selection: {
          ...leg,
          competition: base.competition,
          ligaKey: base.ligaKey ?? leg.ligaKey,
          escudos: base.escudos ?? leg.escudos,
          origenAgenda: base.origenAgenda,
          eventoId: base.eventoId,
          inicio: base.inicio ?? leg.inicio,
          cuotaManual: true,
          cuotaEstimada: true,
          esDatoReal: false,
          fuenteDato: 'Cuota estimada',
        },
      })
    }
  }
  return result
}
