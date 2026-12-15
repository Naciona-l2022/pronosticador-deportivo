import { useEffect, useState } from 'react'
import { loadMatchCenter, type CenterMatch } from '../services/matchCenterService'
import type { Sport } from '../types'
import { addDays, bogotaDateKey, weekStartKey } from '../utils/week'

/**
 * Agenda real de hoy y mañana (ESPN y calendario gratuito, con caché) de los
 * deportes indicados. Solo se carga con `enabled` (p. ej. al abrir "Armar
 * parley"), para no hacer consultas que nadie va a ver.
 */
export function useAgendaMatches(sports: Sport[], enabled: boolean): { matches: CenterMatch[]; loading: boolean } {
  const [byKey, setByKey] = useState<Record<string, { matches: CenterMatch[]; loading: boolean }>>({})
  const signature = sports.join(',')

  useEffect(() => {
    if (!enabled || !signature) return
    const today = bogotaDateKey(Date.now())
    // Si mañana cae en otra semana (domingo), también se carga esa semana.
    const weeks = [...new Set([weekStartKey(today), weekStartKey(addDays(today, 1))])]
    const cancels: (() => void)[] = []
    for (const sport of signature.split(',') as Sport[]) {
      for (const weekStart of weeks) {
        const key = `${sport}|${weekStart}`
        cancels.push(
          loadMatchCenter({ sport, weekStart, leagueKey: 'all' }, (snapshot) =>
            setByKey((current) => ({ ...current, [key]: { matches: snapshot.matches, loading: snapshot.loading } })),
          ),
        )
      }
    }
    return () => cancels.forEach((cancel) => cancel())
  }, [enabled, signature])

  const entries = Object.entries(byKey).filter(([key]) => signature.split(',').includes(key.split('|')[0]))
  return {
    matches: entries.flatMap(([, value]) => value.matches),
    loading: enabled && (entries.length === 0 || entries.some(([, value]) => value.loading)),
  }
}
