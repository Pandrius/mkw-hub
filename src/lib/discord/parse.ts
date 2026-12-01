import { TRACKS, getTrackByAbbr, type Track } from '../../data/tracks.js'
import type { BotMessageKey } from './messages.js'

/** Lógica pura del bot: lectura de las opciones de los comandos (sin red ni base de datos). */

export const RACES_PER_EVENT = 12
const TEAM_SIZE = 6
const MAX_MISSING = 2

export type ParseError = { error: BotMessageKey; vars?: Record<string, string | number> }
export type LineupPlayer = { id: number; name: string }
export type ParsedRace = { results: { player_id: number; position: number }[]; missingHome: number }

export const isParseError = (x: unknown): x is ParseError =>
  typeof x === 'object' && x !== null && 'error' in x

/** "Peckmat = tortelini, Bob; Carl" → ['Peckmat = tortelini', 'Bob', 'Carl'] */
export function parsePlayerList(input: string | undefined): string[] {
  return (input ?? '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Nombre en el juego de una entrada "Usuario = nombre" (igual que resolve_player en la base de datos). */
export function inGameName(entry: string): string {
  const i = entry.indexOf('=')
  return (i >= 0 ? entry.slice(i + 1) : entry).trim()
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Separa "nombre número nombre número" en parejas; `pending` son las palabras sueltas del final (un nombre a medias o sin número). */
export function pairNamePositions(input: string): { pairs: { name: string; position: number }[]; pending: string; bad: string | null } {
  const tokens = input.split(/[\s,;=:]+/).filter(Boolean)
  const pairs: { name: string; position: number }[] = []
  let words: string[] = []
  for (const token of tokens) {
    if (/^\d{1,2}$/.test(token)) {
      if (words.length === 0) return { pairs, pending: '', bad: token }
      pairs.push({ name: words.join(' '), position: Number(token) })
      words = []
    } else words.push(token)
  }
  return { pairs, pending: words.join(' '), bad: null }
}

/**
 * Posiciones de una carrera de war, de dos maneras:
 * - Solo posiciones, en orden de alineación: "1 3 5 7 9 11" (también con comas; `x` o `-` = no corrió).
 * - Con nombres, "nombre número nombre número" (p. ej. "Peckmat 1 Bob 5 Carl 9"; también "Peckmat=1, Bob=5"):
 *   quien no sale en la lista no corrió.
 * Los ausentes del propio equipo se deducen (6 − resultados); los del rival vienen en `missingAway`.
 */
export function parseWarPositions(input: string, lineup: LineupPlayer[], allPlayers: LineupPlayer[], missingAway = 0): ParsedRace | ParseError {
  const text = input.trim()
  if (!text) return { error: 'posEmpty' }

  const results: ParsedRace['results'] = []
  const tokens = text.split(/[\s,;]+/).filter(Boolean)
  if (tokens.every((t) => /^(\d{1,2}|[xX-])$/.test(t))) {
    // Solo posiciones: una por cada hueco de la alineación
    if (tokens.length !== lineup.length) return { error: 'posCount', vars: { n: tokens.length, lineup: lineup.length } }
    for (const [i, token] of tokens.entries()) if (/^\d/.test(token)) results.push({ player_id: lineup[i].id, position: Number(token) })
    return finishRace(results, missingAway)
  }

  const { pairs, pending, bad } = pairNamePositions(text)
  if (bad) return { error: 'posBadToken', vars: { token: bad } }
  if (pending) return { error: 'posNoNumber', vars: { name: pending } }
  if (pairs.length === 0) return { error: 'posEmpty' }

  for (const { name, position } of pairs) {
    const player = allPlayers.find((p) => sameName(p.name, name) || sameName(p.name, inGameName(name)))
    if (!player) return { error: 'posUnknownPlayer', vars: { name } }
    if (results.some((r) => r.player_id === player.id)) return { error: 'posRepeatedPlayer', vars: { name: player.name } }
    results.push({ player_id: player.id, position })
  }
  return finishRace(results, missingAway)
}

/** Comprueba ausentes y posiciones de los resultados ya leídos */
function finishRace(results: ParsedRace['results'], missingAway: number): ParsedRace | ParseError {
  if (results.length > TEAM_SIZE) return { error: 'posCount', vars: { n: results.length, lineup: TEAM_SIZE } }

  const missingHome = TEAM_SIZE - results.length
  if (missingHome > MAX_MISSING) return { error: 'posMissing' }
  if (missingHome + missingAway > MAX_MISSING) return { error: 'posTotalMissing' }

  const racers = TEAM_SIZE * 2 - missingHome - missingAway
  const seen = new Set<number>()
  for (const { position } of results) {
    if (position < 1 || position > racers) return { error: 'posRange', vars: { pos: position, racers } }
    if (seen.has(position)) return { error: 'posRepeated', vars: { pos: position } }
    seen.add(position)
  }
  return { results, missingHome }
}

/**
 * Sugerencias para el parámetro de posiciones de una war: completan lo ya escrito con el siguiente jugador de la
 * alineación (los que ya tienen puesto en el texto no se vuelven a sugerir). Cada sugerencia es el texto entero, porque
 * Discord sustituye el campo completo. No sugiere nada mientras se está escribiendo un número.
 */
export function positionChoices(input: string | undefined, lineup: LineupPlayer[], limit = 25): { name: string; value: string }[] {
  const text = input ?? ''
  if (/\d$/.test(text)) return []
  const { pairs, pending, bad } = pairNamePositions(text)
  if (bad) return []
  const taken = new Set(pairs.map((p) => p.name.toLowerCase()))
  const prefix = pairs.map((p) => `${p.name} ${p.position}`).join(' ')
  const q = pending.toLowerCase()
  // Con el nombre ya completo y un espacio detrás, solo falta el número
  if (q && /\s$/.test(text) && lineup.some((p) => sameName(p.name, pending))) return []
  return lineup
    .filter((p) => !taken.has(p.name.toLowerCase()) && p.name.toLowerCase().includes(q))
    .map((p) => `${prefix}${prefix ? ' ' : ''}${p.name} `)
    .filter((value) => value.length <= 100)
    .slice(0, limit)
    .map((value) => ({ name: value, value }))
}

/** Posición de un lounge: un único número del 1 al 24. */
export function parseLoungePosition(input: string, playerId: number): ParsedRace | ParseError {
  // Admite ordinales: "3.º", "3º", "2nd"
  const text = input.trim().replace(/(st|nd|rd|th)$/i, '').replace(/[.\sºª]+$/, '')
  if (!/^\d{1,2}$/.test(text)) return { error: 'posLounge' }
  const position = Number(text)
  if (position < 1 || position > 24) return { error: 'posLounge' }
  return { results: [{ player_id: playerId, position }], missingHome: 0 }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Pista por abreviatura (rDKP), id (dk-pass) o nombre ("DK Pass"); si no es exacta, la única que contenga el texto. */
export function findTrack(query: string | undefined): Track | undefined {
  const q = (query ?? '').trim()
  if (!q) return undefined
  const exact =
    getTrackByAbbr(q) ?? TRACKS.find((t) => t.id === q.toLowerCase() || norm(t.name) === norm(q))
  if (exact) return exact
  const matches = TRACKS.filter((t) => norm(t.name).includes(norm(q)))
  return matches.length === 1 ? matches[0] : undefined
}

/** Sugerencias de autocompletado (máx. 25, el límite de Discord): primero por abreviatura, luego por nombre. */
export function trackChoices(query: string | undefined, limit = 25): { name: string; value: string }[] {
  const q = (query ?? '').trim().toLowerCase()
  const withAbbr = TRACKS.filter((t): t is Track & { abbr: string } => Boolean(t.abbr))
  const score = (t: Track & { abbr: string }) => {
    if (!q) return 1
    const abbr = t.abbr.toLowerCase()
    if (abbr === q) return 0
    if (abbr.startsWith(q) || abbr.replace(/^r/, '').startsWith(q)) return 1
    if (norm(t.name).includes(norm(q))) return 2
    return -1
  }
  return withAbbr
    .map((t) => ({ t, s: score(t) }))
    .filter(({ s }) => s >= 0)
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map(({ t }) => ({ name: `${t.abbr} · ${t.name}`, value: t.abbr }))
}

/** Siguiente número de carrera libre (el mayor + 1). */
export function nextRaceNo(races: { race_no: number }[]): number {
  return races.reduce((max, r) => Math.max(max, r.race_no), 0) + 1
}

/** Hueco de la alineación por nombre (sin mayúsculas) o por número 1..6; -1 si no está. */
export function findLineupSlot(lineup: LineupPlayer[], query: string): number {
  const q = query.trim()
  if (/^\d$/.test(q)) {
    const i = Number(q) - 1
    return i >= 0 && i < lineup.length ? i : -1
  }
  return lineup.findIndex((p) => sameName(p.name, q) || sameName(p.name, inGameName(q)))
}

/** Alineación guardada (ids) → jugadores; si falta, los 6 primeros jugadores del evento. */
export function lineupPlayers(lineupIds: number[], players: LineupPlayer[]): LineupPlayer[] {
  const byId = new Map(players.map((p) => [p.id, p]))
  const fromIds = lineupIds.map((id) => byId.get(id)).filter((p): p is LineupPlayer => Boolean(p))
  if (fromIds.length > 0) return fromIds
  return [...players].sort((a, b) => a.id - b.id).slice(0, TEAM_SIZE)
}
