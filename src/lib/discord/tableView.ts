import { buildTable, encodeWar, isPointsExpression, MAX_SHARE_LENGTH, newPlayerId, type FreeTeam, type FreeWar } from '../freeTable.js'
import { isAllowedLogoUrl } from '../logoProxy.js'
import { PRESET_IDS } from '../warDesign.js'
import type { BotLang } from './messages.js'
import { isParseError, type ParseError } from './parse.js'
import type { Embed } from './types.js'

/** /table: tabla de una war a partir de los jugadores y sus puntos (lógica pura, sin Discord ni base de datos). */

/** Jugadores por equipo (la web aún no es 24p) */
export const MAX_TABLE_PLAYERS = 12
const COLOR_TABLE = 0xffd500
/** Diseño de la tabla si no se elige otro: el de las competiciones oficiales */
export const DEFAULT_TABLE_DESIGN = 'official'

export type TablePlayerInput = { name: string; points: string }

/** «nombre» + «puntos»: un número o una suma (15+12+10), separados por espacio, «=» o «:» */
const ENTRY = /^(.+?)(?:\s*[=:]\s*|\s+)([+-]?\d+(?:[.,]\d+)?(?:\s*\+\s*[+-]?\d+(?:[.,]\d+)?)*)$/

/** "Peckmat 85, Bob = 70, Carl 15+12+10" → jugadores con sus puntos (sin ordenar: la tabla los ordena sola) */
export function parseTablePlayers(input: string | undefined): TablePlayerInput[] | ParseError {
  const parts = (input ?? '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const out: TablePlayerInput[] = []
  for (const part of parts) {
    const m = ENTRY.exec(part)
    if (!m || !isPointsExpression(m[2])) return { error: 'tableBadEntry', vars: { entry: part } }
    out.push({ name: m[1].trim(), points: m[2].replace(/\s+/g, '') })
  }
  if (out.length > MAX_TABLE_PLAYERS) return { error: 'tableTooMany', vars: { n: MAX_TABLE_PLAYERS } }
  return out
}

/** Plantilla de la ventana de /table: una línea por jugador (1-6 primer equipo, 7-12 rival) con huecos para el nombre y los puntos */
export function tableTemplate(lang: BotLang): string {
  return Array.from({ length: MAX_TABLE_PLAYERS }, (_, i) => (lang === 'es' ? `Jugador ${i + 1} Puntos` : `Player ${i + 1} Points`)).join('\n')
}

/** Línea de la plantilla que no se ha tocado */
const UNTOUCHED = /^(player|jugador)\s*\d+\s+(points|puntos)$/i

/** La plantilla rellena: las líneas 1-6 son del primer equipo y las 7-12 del rival; las vacías o sin tocar se ignoran */
export function parseTemplate(input: string | undefined): { home: TablePlayerInput[]; away: TablePlayerInput[] } | ParseError {
  const lines = (input ?? '').split('\n').map((l) => l.trim())
  const half = (from: number, to: number) => parseTablePlayers(lines.slice(from, to).filter((l) => l && !UNTOUCHED.test(l)).join('\n'))
  // Más de 12 líneas con texto: probablemente se han pegado más jugadores de los que caben
  if (lines.slice(MAX_TABLE_PLAYERS).some(Boolean)) return { error: 'tableTooMany', vars: { n: MAX_TABLE_PLAYERS } }
  const home = half(0, 6)
  if (isParseError(home)) return home
  const away = half(6, 12)
  if (isParseError(away)) return away
  return { home, away }
}


export type TableTeamInput = { tag: string; name: string; logoUrl: string | null; players: TablePlayerInput[] }

const toTeam = (t: TableTeamInput): FreeTeam => ({
  tag: t.tag,
  name: t.name,
  players: t.players.map((p) => ({ id: newPlayerId(), name: p.name, points: p.points })),
})

const label = (t: TableTeamInput) => (t.name && t.name.toLowerCase() !== t.tag.toLowerCase() ? `${t.tag} · ${t.name}` : t.tag)

/** Parámetro de la URL de la imagen con el logo de MKC de un equipo (api/table lo descarga y lo dibuja); vacío si no hay o no es de MKC */
const logoParam = (name: 'lh' | 'la', url: string | null) => (url && isAllowedLogoUrl(url) ? `&${name}=${encodeURIComponent(url)}` : '')

export type TableRequest = { title: string; home: TableTeamInput; away: TableTeamInput; /** Id de un diseño de la web (PRESETS); por defecto, el oficial */ design?: string }

/** Embed con la imagen de la tabla (la misma de los enlaces /t) y el enlace al editor de la web */
export function tableEmbed(req: TableRequest, lang: BotLang, siteUrl: string): Embed | ParseError {
  const war: FreeWar = { title: req.title, home: toTeam(req.home), away: toTeam(req.away) }
  const design = PRESET_IDS.find((id) => id === req.design) ?? DEFAULT_TABLE_DESIGN
  // El enlace al editor lleva el mismo diseño, para que se abra tal como se ve aquí
  const d = encodeWar(war, { preset: design, colors: {} })
  if (d.length > MAX_SHARE_LENGTH) return { error: 'tableTooBig' }
  const data = buildTable(war)

  const diff = data.diff
  const image = `${siteUrl}/api/table?d=${d}&design=${design}&lang=${lang}${logoParam('lh', req.home.logoUrl)}${logoParam('la', req.away.logoUrl)}`
  const link = `${siteUrl}/t?d=${d}`
  return {
    title: data.title || `${data.home.tag} vs ${data.away.tag}`,
    description: `**${data.home.tag}** ${data.home.total} – ${data.away.total} **${data.away.tag}**  (${diff > 0 ? '+' : ''}${diff})`,
    url: link,
    color: COLOR_TABLE,
    image: { url: image },
    author: { name: label(req.home) },
    footer: { text: label(req.away) },
  }
}
