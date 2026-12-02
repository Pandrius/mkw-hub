import { getTrack } from '../../data/tracks.js'
import type { PlayerResult } from '../events'
import type { TimedResult } from '../form'
import { bestAndWorst, computeStats, matchesFilter, MIN_RACES_RELIABLE, type Stats, type StatsFilter, type TrackStats } from '../stats.js'
import { msg, type BotLang } from './messages.js'
import type { Embed, EmbedField } from './types.js'

/** Estadísticas y comparaciones para /stats, /track y /compare (lógica pura, sin Discord ni base de datos). */

const COLOR_STATS = 0x28d7f5
const FIELD_MAX = 1024
/** Carreras mínimas de cada jugador en una pista para compararla */
const MIN_SHARED_RACES = 2
/** Pistas que se listan por lado en /compare */
const COMPARE_ROWS = 5
const LATEST_RACES = 8

export const FILTERS: StatsFilter[] = ['all', 'war', 'lounge', 'sq']
export const asFilter = (v: unknown): StatsFilter => (FILTERS.includes(v as StatsFilter) ? (v as StatsFilter) : 'all')

const code = (lines: string[]) => {
  let shown = lines
  while (shown.join('\n').length + 8 > FIELD_MAX && shown.length > 1) shown = shown.slice(0, -1)
  return '```\n' + shown.join('\n') + '\n```'
}
const fixed = (n: number | null, digits = 2) => (n === null ? '–' : n.toFixed(digits))
const trackLabel = (id: string) => getTrack(id)?.abbr ?? id

/** Resultados que cuentan: filtro War/Lounge/SQ y, si se pide, solo los últimos N eventos (por fecha) */
export function selectTimeline(timeline: TimedResult[], filter: StatsFilter, lastEvents?: number): TimedResult[] {
  const rows = timeline.filter((r) => matchesFilter(r, filter))
  if (!lastEvents) return rows
  const latest = new Map<string, string>()
  for (const r of rows) {
    const seen = latest.get(r.eventId)
    if (!seen || r.date > seen) latest.set(r.eventId, r.date)
  }
  const keep = new Set([...latest.entries()].sort((a, b) => b[1].localeCompare(a[1])).slice(0, lastEvents).map(([id]) => id))
  return rows.filter((r) => keep.has(r.eventId))
}

export const toPlayerResults = (rows: TimedResult[]): PlayerResult[] =>
  rows.map((r) => ({ kind: r.kind, event_id: r.eventId, track_id: r.trackId, position: r.position, racers: r.racers, verified: r.verified, tier: r.tier, section: r.section }))

export const statsOf = (rows: TimedResult[]): Stats => computeStats(toPlayerResults(rows), 'all')

const scopeText = (lang: BotLang, filter: StatsFilter, lastEvents?: number) =>
  [lastEvents ? msg(lang, 'scopeLast', { n: lastEvents }) : msg(lang, 'scopeAll'), filter === 'all' ? null : filter === 'sq' ? 'SQ' : filter === 'war' ? 'War' : 'Lounge']
    .filter(Boolean)
    .join(' · ')

const trackLine = (t: TrackStats) => `${trackLabel(t.trackId).padEnd(6)} ${fixed(t.average).padStart(5)}  ${String(t.races).padStart(3)}×  ${fixed(t.avgPoints, 1).padStart(5)}pts`

// --- /stats -------------------------------------------------------------------------------------
export function statsEmbed(name: string, rows: TimedResult[], lang: BotLang, siteUrl: string, filter: StatsFilter, lastEvents?: number): Embed {
  const stats = statsOf(rows)
  const { best, worst } = bestAndWorst(stats, 5)
  const fields: EmbedField[] = []
  if (best.length > 0) fields.push({ name: msg(lang, 'bestTracks'), value: code(best.map(trackLine)), inline: false })
  if (worst.length > 0) fields.push({ name: msg(lang, 'worstTracks'), value: code(worst.map(trackLine)), inline: false })
  if (fields.length === 0) fields.push({ name: msg(lang, 'tracks'), value: msg(lang, 'notEnoughTracks', { n: MIN_RACES_RELIABLE }) })
  return {
    title: msg(lang, 'statsTitle', { name }),
    description: `${scopeText(lang, filter, lastEvents)}\n${msg(lang, 'statsSummary', { races: stats.races, events: stats.events, avg: fixed(stats.average), pts: fixed(stats.avgPoints, 1) })}`,
    url: siteUrl,
    color: COLOR_STATS,
    fields,
    footer: { text: msg(lang, 'web') },
  }
}

// --- /track -------------------------------------------------------------------------------------
export function trackEmbed(name: string, trackId: string, rows: TimedResult[], lang: BotLang, siteUrl: string, filter: StatsFilter): Embed {
  const onTrack = rows.filter((r) => r.trackId === trackId && !r.section)
  const track = getTrack(trackId)
  const stats = statsOf(onTrack).tracks[0]
  const latest = [...onTrack].sort((a, b) => b.date.localeCompare(a.date) || b.raceNo - a.raceNo).slice(0, LATEST_RACES)
  const spread = new Map<number, number>()
  for (const r of onTrack) spread.set(r.position, (spread.get(r.position) ?? 0) + 1)
  const common = [...spread.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3)

  const fields: EmbedField[] = [
    { name: msg(lang, 'latestRaces'), value: latest.map((r) => `${r.position}º`).join(' · ') || '–' },
    { name: msg(lang, 'commonPositions'), value: common.map(([pos, n]) => `${pos}º ×${n}`).join(' · ') || '–' },
  ]
  return {
    title: msg(lang, 'trackTitle', { name, track: `${track?.abbr ?? trackId} · ${track?.name ?? ''}`.trim() }),
    description: `${scopeText(lang, filter)}\n${msg(lang, 'trackSummary', { races: stats.races, avg: fixed(stats.average), best: stats.best, pts: fixed(stats.avgPoints, 1) })}`,
    url: siteUrl,
    color: COLOR_STATS,
    fields,
    footer: { text: msg(lang, 'web') },
  }
}

// --- /compare -----------------------------------------------------------------------------------
export type CompareSide = { name: string; rows: TimedResult[] }

type SharedTrack = { trackId: string; a: TrackStats; b: TrackStats; diff: number }

/** Pistas con carreras de los dos; diff < 0 = la media de A es mejor (más baja) */
export function sharedTracks(a: Stats, b: Stats): SharedTrack[] {
  const byId = new Map(b.tracks.map((t) => [t.trackId, t]))
  return a.tracks
    .flatMap((ta) => {
      const tb = byId.get(ta.trackId)
      return tb && ta.races >= MIN_SHARED_RACES && tb.races >= MIN_SHARED_RACES ? [{ trackId: ta.trackId, a: ta, b: tb, diff: Math.round((ta.average - tb.average) * 100) / 100 }] : []
    })
    .sort((x, y) => x.diff - y.diff)
}

export function compareEmbed(a: CompareSide, b: CompareSide, lang: BotLang, siteUrl: string, filter: StatsFilter, lastEvents?: number): Embed {
  const sa = statsOf(a.rows)
  const sb = statsOf(b.rows)
  const width = Math.min(14, Math.max(a.name.length, b.name.length, 6))
  const cut = (s: string) => s.slice(0, width).padStart(width)
  const lines = [
    `${''.padEnd(10)}${cut(a.name)} ${cut(b.name)}`,
    `${msg(lang, 'cmpRaces').padEnd(10)}${cut(String(sa.races))} ${cut(String(sb.races))}`,
    `${msg(lang, 'cmpAvgPos').padEnd(10)}${cut(fixed(sa.average))} ${cut(fixed(sb.average))}`,
    `${msg(lang, 'cmpAvgPts').padEnd(10)}${cut(fixed(sa.avgPoints, 1))} ${cut(fixed(sb.avgPoints, 1))}`,
  ]
  const fields: EmbedField[] = [{ name: msg(lang, 'compareOverall'), value: code(lines) }]

  const shared = sharedTracks(sa, sb)
  if (shared.length === 0) {
    fields.push({ name: msg(lang, 'compareTracks'), value: msg(lang, 'compareNoShared', { n: MIN_SHARED_RACES }) })
  } else {
    // En la lista de cada jugador va primero su media y la diferencia siempre sale con + (lo que le saca al otro), no relativa a uno solo
    const row = (own: 'a' | 'b') => (s: SharedTrack) => {
      const other = own === 'a' ? 'b' : 'a'
      return `${trackLabel(s.trackId).padEnd(6)} ${fixed(s[own].average).padStart(5)} vs ${fixed(s[other].average).padEnd(5)} +${Math.abs(s.diff).toFixed(2)}`
    }
    const aBetter = shared.filter((s) => s.diff < 0).slice(0, COMPARE_ROWS)
    const bBetter = shared.filter((s) => s.diff > 0).reverse().slice(0, COMPARE_ROWS)
    if (aBetter.length > 0) fields.push({ name: msg(lang, 'compareAhead', { name: a.name }), value: code(aBetter.map(row('a'))) })
    if (bBetter.length > 0) fields.push({ name: msg(lang, 'compareAhead', { name: b.name }), value: code(bBetter.map(row('b'))) })
  }
  const aWins = shared.filter((s) => s.diff < 0).length
  const bWins = shared.filter((s) => s.diff > 0).length
  return {
    title: `${a.name} vs ${b.name}`,
    description: `${scopeText(lang, filter, lastEvents)}\n${msg(lang, 'compareScore', { a: a.name, b: b.name, aWins, bWins, total: shared.length })}`,
    url: siteUrl,
    color: COLOR_STATS,
    fields,
    footer: { text: msg(lang, 'web') },
  }
}
