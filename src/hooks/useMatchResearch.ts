import { useEffect, useRef, useState } from 'react'
import { loadMatchDetail, type MatchDetail, type MatchRef } from '../services/matchDetailService'
import { loadResearch } from '../services/researchService'
import type { ParleyLeg } from '../types'
import { matchKeyOf } from '../utils/matchKey'
import type { MatchResearch } from '../utils/matchResearch'

/** Investigación de un partido y su ficha de ESPN (cuotas DraftKings, si hay). */
export interface MatchResearchEntry {
  research: MatchResearch | null
  detail: MatchDetail | null
}

/**
 * Investigación previa de los partidos del ticket. Cada partido se pide una
 * sola vez (fichas e investigaciones salen de su caché por partido y
 * jornada); el resultado llega por `onResult` y queda en el mapa devuelto
 * (clave de matchKeyOf → investigación, null si no hay datos suficientes).
 */
export function useMatchResearch(
  refs: MatchRef[],
  selections: ParleyLeg[],
  onResult?: (key: string, entry: MatchResearchEntry) => void,
): Record<string, MatchResearchEntry> {
  const [results, setResults] = useState<Record<string, MatchResearchEntry>>({})
  const requested = useRef(new Set<string>())
  const latest = useRef({ selections, onResult })
  useEffect(() => {
    latest.current = { selections, onResult }
  })
  const keys = refs.map(matchKeyOf).join('§')

  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    for (const ref of refs) {
      if (ref.sport === 'tenis') continue
      const key = matchKeyOf(ref)
      if (requested.current.has(key)) continue
      requested.current.add(key)
      void (async (): Promise<MatchResearchEntry> => {
        const detail = await loadMatchDetail(ref).catch(() => null)
        const research = await loadResearch(ref, { detail, selections: latest.current.selections }).catch(() => null)
        return { research, detail: detail?.state === 'ok' ? detail : null }
      })().then((entry) => {
        // Desmontado: no se toca el estado (la caché ya lo guardó).
        if (!mounted.current) return
        setResults((current) => ({ ...current, [key]: entry }))
        latest.current.onResult?.(key, entry)
      })
    }
    // `keys` resume los partidos: refs cambia de identidad en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys])

  return results
}
