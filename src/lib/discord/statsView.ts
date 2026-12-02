import { getTrack } from '../../data/tracks.js'
import type { CompareCardData } from '../compareCard.js'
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

/** Lo que se enseña en la tarjeta de /compare por pistas: las cifras generales y dónde va mejor cada uno (la diferencia siempre con +) */
export function trackCompareModel(a: CompareSide, b: CompareSide, lang: BotLang, filter: StatsFilter, lastEvents?: number): CompareCardData {
  const sa = statsOf(a.rows)
  const sb = statsOf(b.rows)
  const lower = (x: number | null, y: number | null): 'a' | 'b' | null => (x === null || y === null || x === y ? null : x < y ? 'a' : 'b')
  const rows: CompareCardData['rows'] = [
    { label: msg(lang, 'cmpRaces'), a: String(sa.races), b: String(sb.races), better: null },
    { label: msg(lang, 'cmpAvgPos'), a: fixed(sa.average), b: fixed(sb.average), better: lower(sa.average, sb.average) },
    { label: msg(lang, 'cmpAvgPts'), a: fixed(sa.avgPoints, 1), b: fixed(sb.avgPoints, 1), better: lower(sb.avgPoints, sa.avgPoints) },
  ]
  const shared = sharedTracks(sa, sb)
  // En la lista de cada jugador va primero su media y la diferencia siempre sale con + (lo que le saca al otro)
  const list = (side: 'a' | 'b', picked: SharedTrack[]): CompareCardData['lists'][number] => {
    const other = side === 'a' ? 'b' : 'a'
    return {
      side,
      title: msg(lang, 'compareAhead', { name: side === 'a' ? a.name : b.name }),
      rows: picked.slice(0, COMPARE_ROWS).map((t) => ({ label: trackLabel(t.trackId), own: fixed(t[side].average), other: fixed(t[other].average), gain: `+${Math.abs(t.diff).toFixed(2)}` })),
    }
  }
  const aWins = shared.filter((t) => t.diff < 0)
  const bWins = shared.filter((t) => t.diff > 0).reverse()
  return {
    nameA: a.name,
    nameB: b.name,
    kind: msg(lang, 'compareKindTracks'),
    scope: scopeText(lang, filter, lastEvents),
    overall: msg(lang, 'compareOverall'),
    rows,
    note: shared.length === 0 ? msg(lang, 'compareNoShared', { n: MIN_SHARED_RACES }) : msg(lang, 'compareScore', { a: a.name, b: b.name, aWins: aWins.length, bWins: bWins.length, total: shared.length }),
    lists: [list('a', aWins), list('b', bWins)],
  }
}

export type CompareEmbedOptions = {
  aId: string
  bId: string
  filter: StatsFilter
  events: number | undefined
  design?: string
  lang: BotLang
  siteUrl: string
  version: string
}

/** El mensaje de /compare por pistas: una línea de texto y la tarjeta (la dibuja api/table con kind=compare) */
export function compareEmbed(model: CompareCardData, o: CompareEmbedOptions): Embed {
  const params = new URLSearchParams({ kind: 'compare', m: 'tracks', p: o.aId, o: o.bId, type: o.filter, design: o.design ?? 'official', lang: o.lang, v: o.version })
  if (o.events) params.set('events', String(o.events))
  return {
    title: `${model.nameA} vs ${model.nameB}`,
    description: [model.scope, model.note].filter(Boolean).join('\n'),
    url: o.siteUrl,
    color: COLOR_STATS,
    image: { url: `${o.siteUrl}/api/table?${params.toString()}` },
    footer: { text: msg(o.lang, 'web') },
  }
}
