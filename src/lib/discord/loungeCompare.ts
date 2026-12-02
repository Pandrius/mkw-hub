import { avgPlace, type LoungeChange } from '../lounge.js'
import type { LoungeSummary } from '../loungeCard.js'
import { mean, round1 } from '../statMath.js'
import { msg, type BotLang } from './messages.js'
import type { Embed } from './types.js'

/** /compare mode:lounge: tus estadísticas del Lounge frente a las de otro jugador, en las mesas que habéis jugado juntos o, si no hay ninguna, en general */

export type LoungeSide = { name: string; summary: LoungeSummary }

const MIN = 60_000
const COLOR_LOUNGE = 0x22e07f
/** Dos cambios son de la misma mesa si son del mismo tier y número de equipos y de la misma hora (como al buscar el MMR de un compañero) */
const SAME_TABLE_MS = 2 * MIN

const tablesOf = (changes: LoungeChange[]) =>
  changes.filter((c) => c.reason === 'Table').sort((a, b) => a.time.localeCompare(b.time) || a.changeId - b.changeId)

/** Mesas en las que han jugado los dos (como compañeros o rivales), emparejadas: la de A y la de B de cada una, de más antigua a más reciente */
export function sharedTables(a: LoungeChange[], b: LoungeChange[]): { a: LoungeChange; b: LoungeChange }[] {
  const used = new Set<number>()
  const out: { a: LoungeChange; b: LoungeChange }[] = []
  const bTables = tablesOf(b)
  for (const ta of tablesOf(a)) {
    const at = Date.parse(ta.time)
    const match = bTables.find((tb) => !used.has(tb.changeId) && tb.tier === ta.tier && tb.numTeams === ta.numTeams && Math.abs(Date.parse(tb.time) - at) <= SAME_TABLE_MS)
    if (match) {
      used.add(match.changeId)
      out.push({ a: ta, b: match })
    }
  }
  return out
}

type Line = { tables: number; winRate: number; avgScore: number | null; avgRank: number | null; net: number }

function lineOf(rows: LoungeChange[]): Line {
  const scored = rows.filter((r) => r.score !== null)
  return {
    tables: rows.length,
    winRate: rows.length ? Math.round((rows.filter((r) => r.delta > 0).length / rows.length) * 100) : 0,
    avgScore: scored.length ? round1(mean(scored.map((r) => r.score as number))) : null,
    avgRank: avgPlace(rows),
    net: rows.reduce((acc, r) => acc + r.delta, 0),
  }
}

const LABELS: Record<BotLang, Record<'mmr' | 'peak' | 'tables' | 'wins' | 'avg' | 'rank' | 'net', string>> = {
  en: { mmr: 'MMR', peak: 'Peak MMR', tables: 'Tables', wins: 'Win rate', avg: 'Avg score', rank: 'Avg rank', net: 'MMR ±' },
  es: { mmr: 'MMR', peak: 'MMR máx.', tables: 'Mesas', wins: '% victorias', avg: 'Media', rank: 'Puesto medio', net: 'MMR ±' },
}

const fixed = (n: number | null, digits = 1) => (n === null ? '–' : n.toFixed(digits))
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`

/**
 * El mensaje de la comparación. `events` limita a las últimas N mesas de cada uno (de las compartidas, si las hay). Devuelve null si
 * ninguno de los dos tiene mesas con ese límite.
 */
export function loungeCompareEmbed(a: LoungeSide, b: LoungeSide, lang: BotLang, siteUrl: string, events?: number): Embed | null {
  const take = <T>(rows: T[]) => (events ? rows.slice(-events) : rows)
  const shared = take(sharedTables(a.summary.changes, b.summary.changes))
  const together = shared.length > 0
  const rowsA = together ? shared.map((s) => s.a) : take(tablesOf(a.summary.changes))
  const rowsB = together ? shared.map((s) => s.b) : take(tablesOf(b.summary.changes))
  if (rowsA.length === 0 || rowsB.length === 0) return null

  const la = lineOf(rowsA)
  const lb = lineOf(rowsB)
  const peakOf = (s: LoungeSide) => Math.max(s.summary.maxMmr ?? 0, ...s.summary.changes.map((c) => c.newMmr))
  const mmrOf = (s: LoungeSide) => s.summary.mmr ?? s.summary.changes.at(-1)?.newMmr ?? null

  const L = LABELS[lang]
  const width = Math.min(14, Math.max(a.name.length, b.name.length, 6))
  const cut = (s: string) => s.slice(0, width).padStart(width)
  const row = (label: string, x: string, y: string) => `${label.padEnd(13)}${cut(x)} ${cut(y)}`
  const lines = [
    `${''.padEnd(13)}${cut(a.name)} ${cut(b.name)}`,
    row(L.mmr, String(mmrOf(a) ?? '–'), String(mmrOf(b) ?? '–')),
    row(L.peak, String(peakOf(a) || '–'), String(peakOf(b) || '–')),
    row(L.tables, String(la.tables), String(lb.tables)),
    row(L.wins, `${la.winRate}%`, `${lb.winRate}%`),
    row(L.avg, fixed(la.avgScore), fixed(lb.avgScore)),
    row(L.rank, fixed(la.avgRank), fixed(lb.avgRank)),
    row(L.net, signed(la.net), signed(lb.net)),
  ]

  const last = events ? msg(lang, 'compareLoungeLast', { n: events }) : ''
  const scope = together ? msg(lang, 'compareLoungeTogether', { n: shared.length }) : msg(lang, 'compareLoungeGeneral')
  // Con mesas juntos: en cuántas hizo más puntos cada uno
  const outscore = (x: 'a' | 'b') => shared.filter((s) => s[x].score !== null && s[x === 'a' ? 'b' : 'a'].score !== null && (s[x].score as number) > (s[x === 'a' ? 'b' : 'a'].score as number)).length
  const versus = together ? `\n${msg(lang, 'compareLoungeOutscored', { a: a.name, b: b.name, aWins: outscore('a'), bWins: outscore('b'), total: shared.length })}` : ''
  return {
    title: `${a.name} vs ${b.name} · Lounge`,
    description: `${scope}${last}${versus}`,
    url: siteUrl,
    color: COLOR_LOUNGE,
    fields: [{ name: msg(lang, 'compareOverall'), value: '```\n' + lines.join('\n') + '\n```' }],
    footer: { text: msg(lang, 'web') },
  }
}
