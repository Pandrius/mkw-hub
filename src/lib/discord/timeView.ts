import { TRACKS, getTrack, getTrackColor, trackImagePath } from '../../data/tracks.js'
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

const COLOR_DEFAULT = 0x3fabb8
const DESCRIPTION_MAX = 4000

/** 106873 → 1:46.873 (como se escriben los tiempos en la comunidad) */
export function clock(ms: number): string {
  const minutes = Math.floor(ms / 60000)
  const seconds = Math.floor((ms % 60000) / 1000)
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
}

/** «NITA», «FLAP», «NITA FLAP»; vacío en la categoría normal (carrera con objetos), que no hace falta nombrar */
export const modeTag = (m: TtMode) => [m.nita ? 'NITA' : '', m.flap ? 'FLAP' : ''].filter(Boolean).join(' ')

/** Para los mensajes de texto: «NITA FLAP» o «Race» si es la normal */
export const modeLabel = (lang: BotLang, m: TtMode) => modeTag(m) || msg(lang, 'timeRace')

export const trackLabel = (id: string) => getTrack(id)?.abbr ?? id

/** Título del embed: «rAF2» y, si no es la categoría normal, «rAF2 - NITA» */
const titleOf = (trackId: string, m: TtMode) => (modeTag(m) ? `${trackLabel(trackId)} - ${modeTag(m)}` : trackLabel(trackId))

/** Franja de la izquierda del embed: el color de fondo de la placa de la pista */
function trackColor(trackId: string): number {
  const hex = /^#([0-9a-f]{6})$/i.exec(getTrackColor(getTrack(trackId)) ?? '')
  return hex ? parseInt(hex[1], 16) : COLOR_DEFAULT
}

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

/** Captura de la pista (la misma de la web, una de las 48 imágenes) para la miniatura; undefined si no tiene */
export function trackImageUrl(siteUrl: string, trackId: string): string | undefined {
  const track = getTrack(trackId)
  const path = track ? trackImagePath(track) : undefined
  return path ? `${siteUrl.replace(/\/$/, '')}/${path}` : undefined
}

/** Tiempo suelto de un jugador: «Peckmat - 1:46.873», con la miniatura de la pista y su color a la izquierda */
export function playerTimeEmbed(siteUrl: string, who: string, trackId: string, mode: TtMode, row: TimeRow): Embed {
  const image = trackImageUrl(siteUrl, trackId)
  return {
    title: titleOf(trackId, mode),
    description: `${who} - \`${clock(row.timeMs)}\``,
    color: trackColor(trackId),
    ...(image ? { thumbnail: { url: image } } : {}),
  }
}

/** Un equipo en una pista: el mejor tiempo de cada miembro, de mejor a peor, como una lista numerada */
export function teamTimeEmbed(siteUrl: string, teamLabel: string, trackId: string, mode: TtMode, rows: TimeRow[]): Embed {
  const image = trackImageUrl(siteUrl, trackId)
  const lines = bestPerPlayer(rows).map((r, i) => `${i + 1}. ${r.playerName} - \`${clock(r.timeMs)}\``)
  return {
    title: titleOf(trackId, mode),
    author: { name: teamLabel },
    description: lines.join('\n').slice(0, DESCRIPTION_MAX),
    color: trackColor(trackId),
    ...(image ? { thumbnail: { url: image } } : {}),
  }
}

/** Todas las pistas de un jugador (su mejor tiempo en cada una) o de un equipo (el mejor de sus miembros y de quién es) */
export function allTimesEmbed(lang: BotLang, who: string, mode: TtMode, rows: TimeRow[], withPlayer: boolean): Embed {
  const best = bestPerTrack(rows)
  const lines = best.map((r) => `${trackLabel(r.trackId)} - \`${clock(r.timeMs)}\`${withPlayer ? ` ${r.playerName}` : ''}`)
  return {
    title: modeTag(mode) ? `${who} - ${modeTag(mode)}` : who,
    description: lines.join('\n').slice(0, DESCRIPTION_MAX),
    color: COLOR_DEFAULT,
    footer: { text: msg(lang, 'timeTracksCount', { n: best.length, total: TRACKS.filter((t) => t.abbr).length }) },
  }
}
