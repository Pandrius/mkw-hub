import { TRACKS, getTrack, trackImagePath } from '../../data/tracks.js'
import { formatTime } from '../time.js'
import { msg, type BotLang } from './messages.js'
import type { Embed } from './types.js'

/**
 * Contrarreloj en el bot (/time, /display_time, /display_all_times): textos y listas (lógica pura, sin Discord ni base de datos).
 * Los tiempos son los de la tabla time_trials de la web; categoría 'race' = carrera completa, 'flap' = vuelta rápida.
 */

export type TtMode = { flap: boolean; nita: boolean }
export type TtCategory = 'race' | 'flap'
export const categoryOf = (m: TtMode): TtCategory => (m.flap ? 'flap' : 'race')

/** Tiempo de un jugador en una pista */
export type TimeRow = { trackId: string; timeMs: number; playerName: string; profileId: string | null }

const COLOR_TIME = 0x3fabb8
const DESCRIPTION_MAX = 4000

/** «Race», «Flap · NITA»… */
export const modeLabel = (lang: BotLang, m: TtMode) => `${msg(lang, m.flap ? 'timeFlap' : 'timeRace')}${m.nita ? ' · NITA' : ''}`

export const trackLabel = (id: string) => getTrack(id)?.abbr ?? id

/** Mejor tiempo de cada jugador (agrupa por perfil o, si no lo tiene, por nombre) en las filas dadas, de más rápido a más lento */
export function bestPerPlayer(rows: TimeRow[]): TimeRow[] {
  const best = new Map<string, TimeRow>()
  for (const r of rows) {
    const key = r.profileId ? `id:${r.profileId}` : `name:${r.playerName.trim().toLowerCase()}`
    const prev = best.get(key)
    if (!prev || r.timeMs < prev.timeMs) best.set(key, r)
  }
  return [...best.values()].sort((a, b) => a.timeMs - b.timeMs || a.playerName.localeCompare(b.playerName))
}

/** El mejor tiempo de cada pista, en el orden del juego */
export function bestPerTrack(rows: TimeRow[]): TimeRow[] {
  const best = new Map<string, TimeRow>()
  for (const r of rows) {
    const prev = best.get(r.trackId)
    if (!prev || r.timeMs < prev.timeMs) best.set(r.trackId, r)
  }
  const order = new Map(TRACKS.map((t, i) => [t.id, i]))
  return [...best.values()].sort((a, b) => (order.get(a.trackId) ?? 999) - (order.get(b.trackId) ?? 999))
}

const code = (lines: string[]) => '```\n' + lines.join('\n') + '\n```'

/** Captura de la pista (la misma de la web) para enseñarla en el embed; undefined si no tiene */
export function trackImageUrl(siteUrl: string, trackId: string): string | undefined {
  const track = getTrack(trackId)
  const path = track ? trackImagePath(track) : undefined
  return path ? `${siteUrl.replace(/\/$/, '')}/${path}` : undefined
}

/** Un jugador: su mejor tiempo en una pista, con la foto de la pista */
export function playerTimeEmbed(lang: BotLang, siteUrl: string, who: string, trackId: string, mode: TtMode, row: TimeRow): Embed {
  const track = getTrack(trackId)
  const image = trackImageUrl(siteUrl, trackId)
  return {
    title: `${who} · ${trackLabel(trackId)}`,
    description: `**${formatTime(row.timeMs)}**\n${track?.name ?? trackId} · ${modeLabel(lang, mode)}`,
    color: COLOR_TIME,
    ...(image ? { image: { url: image } } : {}),
  }
}

/** Un equipo en una pista: el mejor tiempo de cada miembro, de mejor a peor */
export function teamTimeEmbed(lang: BotLang, teamLabel: string, trackId: string, mode: TtMode, rows: TimeRow[]): Embed {
  const track = getTrack(trackId)
  const ranking = bestPerPlayer(rows)
  const width = Math.max(...ranking.map((r) => formatTime(r.timeMs).length))
  const lines = ranking.map((r, i) => `${String(i + 1).padStart(2)}. ${formatTime(r.timeMs).padEnd(width)}  ${r.playerName}`)
  return {
    title: `${teamLabel} · ${trackLabel(trackId)}`,
    description: `${track?.name ?? trackId} · ${modeLabel(lang, mode)}\n${code(lines)}`.slice(0, DESCRIPTION_MAX),
    color: COLOR_TIME,
  }
}

/** Todas las pistas de un jugador (su mejor tiempo en cada una) o de un equipo (el mejor de sus miembros y de quién es) */
export function allTimesEmbed(lang: BotLang, who: string, mode: TtMode, rows: TimeRow[], withPlayer: boolean): Embed {
  const best = bestPerTrack(rows)
  const abbrWidth = Math.max(...best.map((r) => trackLabel(r.trackId).length))
  const timeWidth = Math.max(...best.map((r) => formatTime(r.timeMs).length))
  const lines = best.map((r) => `${trackLabel(r.trackId).padEnd(abbrWidth)}  ${formatTime(r.timeMs).padEnd(timeWidth)}${withPlayer ? `  ${r.playerName}` : ''}`)
  return {
    title: `${who} · ${modeLabel(lang, mode)}`,
    description: `${msg(lang, 'timeTracksCount', { n: best.length, total: TRACKS.filter((t) => t.abbr).length })}\n${code(lines)}`.slice(0, DESCRIPTION_MAX),
    color: COLOR_TIME,
  }
}
