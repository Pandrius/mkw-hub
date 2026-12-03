/*
 * Últimas mesas del Lounge de un jugador (/last del bot de Discord): cuántas hay y cuáles son, sacadas de la API oficial del Lounge (lo que la
 * web ya guarda en lounge_changes). La tarjeta que se dibuja es la misma de /stats (loungeCard.ts) calculada solo con esas mesas.
 * Sus imports llevan .js por las funciones de Vercel.
 */
import { avgPlace, formatOf, type LoungeChange, type LoungeFormat } from './lounge.js'

/** Mesas por defecto */
export const DEFAULT_LAST = 5

export type LastEvent = {
  changeId: number
  /** ISO */
  date: string
  tier: string | null
  score: number | null
  /** Puesto del equipo en la mesa */
  rank: number | null
  /** Puesto individual entre todos los jugadores de la mesa, como si fuera FFA (null si no se sabe) */
  place: number | null
  delta: number
  newMmr: number
  /** Modo de juego: FFA, 2v2, 3v3, 4v4 o 6v6 (null si no se sabe) */
  mode: string | null
  /** Media de las puntuaciones de tus compañeros de equipo (null en las mesas sin equipos) */
  partnerAvg: number | null
}

export type LastSummary = {
  name: string
  /** MMR actual en el Lounge (null si no hay cuenta enlazada) */
  mmr: number | null
  /** Récord de MMR de la cuenta (null si no se sabe) */
  peak: number | null
  /** Mesas que tiene en total */
  total: number
  /** Las más recientes primero */
  events: LastEvent[]
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Cómo se llama cada formato de mesa de 12 jugadores: por el tamaño de los equipos */
const MODE_LABEL: Record<LoungeFormat, string> = { ffa: 'FFA', duo: '2v2', trio: '3v3', squad: '4v4', war: '6v6' }

/** Modo de juego de una mesa según su número de equipos (12 = FFA, 6 = 2v2, 4 = 3v3, 3 = 4v4, 2 = 6v6) */
export function modeOf(numTeams: number | null): string | null {
  const f = formatOf(numTeams)
  return f ? MODE_LABEL[f] : null
}

/** Las `count` últimas mesas del Lounge (más recientes primero) y cuántas hay en total; solo mesas, no bonus ni penalizaciones */
export function buildLastEvents(changes: LoungeChange[], count: number): { events: LastEvent[]; total: number; peak: number | null } {
  const tables = changes
    .filter((c) => c.reason === 'Table')
    .sort((a, b) => b.time.localeCompare(a.time) || b.changeId - a.changeId)
  const events = tables.slice(0, Math.max(1, count)).map(
    (c): LastEvent => ({
      changeId: c.changeId,
      date: c.time,
      tier: c.tier,
      score: c.score,
      rank: c.rank,
      place: typeof c.place === 'number' && c.place > 0 ? c.place : null,
      delta: c.delta,
      newMmr: c.newMmr,
      mode: modeOf(c.numTeams),
      partnerAvg: c.partnerScores.length > 0 ? round1(c.partnerScores.reduce((a, b) => a + b, 0) / c.partnerScores.length) : null,
    }),
  )
  return { events, total: tables.length, peak: changes.length ? Math.max(...changes.map((c) => c.newMmr)) : null }
}

/** Puesto individual medio de unos eventos ya montados, como si todos fueran FFA */
export const avgPlaceOf = (events: LastEvent[]): number | null => avgPlace(events.map((e) => ({ place: e.place }) as LoungeChange))
