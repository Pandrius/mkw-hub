import type { EventKind, PlayerResult } from './events'
import { POINTS } from './scoring.js'

/** SQ no es un tipo de evento sino un tier del Lounge que se conoce al verificar: aparte de War y Lounge */
export type StatsFilter = 'all' | EventKind | 'sq'

export const isSq = (r: { tier?: string | null }) => r.tier === 'SQ'

/** War y Lounge no incluyen las SQ verificadas (salen en su propio filtro); Todo incluye todo */
export function matchesFilter(r: { kind: EventKind; tier?: string | null }, filter: StatsFilter): boolean {
  if (filter === 'all') return true
  return filter === 'sq' ? isSq(r) : r.kind === filter && !isSq(r)
}

export type TrackStats = {
  trackId: string
  races: number
  average: number
  avgPoints: number
  best: number
}

export type Stats = {
  races: number
  events: number
  average: number | null
  avgPoints: number | null
  tracks: TrackStats[]
}

/** Carreras mínimas en una pista para que su media cuente como fiable (mejores/peores pistas) */
export const MIN_RACES_RELIABLE = 3

const round2 = (n: number) => Math.round(n * 100) / 100

function pointsForPos(position: number): number {
  if (position >= 1 && position <= 12) {
    return POINTS[position - 1]
  }
  return 0
}

export function computeStats(results: PlayerResult[], filter: StatsFilter): Stats {
  const rows = results.filter((r) => matchesFilter(r, filter))
  const byTrack = new Map<string, number[]>()
  // Los tramos cuentan en lo general pero no son una pista
  for (const r of rows) if (!r.section) byTrack.set(r.track_id, [...(byTrack.get(r.track_id) ?? []), r.position])

  const tracks = [...byTrack.entries()]
    .map(([trackId, positions]) => {
      const avgPos = round2(positions.reduce((a, b) => a + b, 0) / positions.length)
      const totalPoints = positions.reduce((sum, pos) => sum + pointsForPos(pos), 0)
      const avgPoints = round2(totalPoints / positions.length)
      return {
        trackId,
        races: positions.length,
        average: avgPos,
        avgPoints,
        best: Math.min(...positions),
      }
    })
    .sort((a, b) => a.average - b.average || b.races - a.races)

  const totalPoints = rows.reduce((sum, r) => sum + pointsForPos(r.position), 0)

  return {
    races: rows.length,
    events: new Set(rows.map((r) => r.event_id)).size,
    average: rows.length ? round2(rows.reduce((a, r) => a + r.position, 0) / rows.length) : null,
    avgPoints: rows.length ? round2(totalPoints / rows.length) : null,
    tracks,
  }
}

/** Mejores y peores pistas entre las que tienen datos suficientes */
export function bestAndWorst(stats: Stats, n = 3): { best: TrackStats[]; worst: TrackStats[] } {
  const reliable = stats.tracks.filter((t) => t.races >= MIN_RACES_RELIABLE)
  const best = reliable.slice(0, n)
  const worst = reliable
    .slice()
    .reverse()
    .filter((t) => !best.includes(t))
    .slice(0, n)
  return { best, worst }
}
