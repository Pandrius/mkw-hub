import { buildTable, encodeWar, isPointsExpression, MAX_SHARE_LENGTH, newPlayerId, type FreeTeam, type FreeWar } from '../freeTable.js'
import { isAllowedLogoUrl } from '../logoProxy.js'
import { msg, type BotLang } from './messages.js'
import type { ParseError } from './parse.js'
import type { Embed } from './types.js'

/** /table: tabla de una war a partir de los jugadores y sus puntos (lógica pura, sin Discord ni base de datos). */

/** Jugadores por equipo (la web aún no es 24p) */
export const MAX_TABLE_PLAYERS = 12
const COLOR_TABLE = 0xffd500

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

export type TableTeamInput = { tag: string; name: string; logoUrl: string | null; players: TablePlayerInput[] }

const toTeam = (t: TableTeamInput): FreeTeam => ({
  tag: t.tag,
  name: t.name,
  players: t.players.map((p) => ({ id: newPlayerId(), name: p.name, points: p.points })),
})

const label = (t: TableTeamInput) => (t.name && t.name.toLowerCase() !== t.tag.toLowerCase() ? `${t.tag} · ${t.name}` : t.tag)

/** Logo de MKC a través de nuestro proxy (Discord lo muestra sin problemas de hotlinking); null si no es un logo permitido */
const logoSrc = (siteUrl: string, url: string | null) => (url && isAllowedLogoUrl(url) ? `${siteUrl}/api/logo?u=${encodeURIComponent(url)}` : undefined)

export type TableRequest = { title: string; home: TableTeamInput; away: TableTeamInput }

/** Embed con la imagen de la tabla (la misma de los enlaces /t) y el enlace al editor de la web */
export function tableEmbed(req: TableRequest, lang: BotLang, siteUrl: string): Embed | ParseError {
  const war: FreeWar = { title: req.title, home: toTeam(req.home), away: toTeam(req.away) }
  const d = encodeWar(war)
  if (d.length > MAX_SHARE_LENGTH) return { error: 'tableTooBig' }
  const data = buildTable(war)

  const diff = data.diff
  const homeLogo = logoSrc(siteUrl, req.home.logoUrl)
  const awayLogo = logoSrc(siteUrl, req.away.logoUrl)
  const link = `${siteUrl}/t?d=${d}`
  return {
    title: data.title || `${data.home.tag} vs ${data.away.tag}`,
    description: `**${data.home.tag}** ${data.home.total} – ${data.away.total} **${data.away.tag}**  (${diff > 0 ? '+' : ''}${diff})\n[${msg(lang, 'tableLink')}](${link})`,
    url: link,
    color: COLOR_TABLE,
    image: { url: `${siteUrl}/api/og?kind=table&d=${d}&lang=${lang}` },
    author: { name: label(req.home), ...(homeLogo ? { icon_url: homeLogo } : {}) },
    footer: { text: label(req.away), ...(awayLogo ? { icon_url: awayLogo } : {}) },
  }
}
