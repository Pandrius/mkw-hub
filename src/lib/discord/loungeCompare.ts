import type { CompareCardData } from '../compareCard.js'
import { avgPlace, type LoungeChange } from '../lounge.js'
import type { LoungeSummary } from '../loungeCard.js'
import { mean, round1 } from '../statMath.js'
import { rankColorInt, rankOfMmr } from '../loungeRanks.js'
import { DEFAULT_CARD_DESIGN } from './loungeView.js'
import { msg, type BotLang } from './messages.js'
import type { Embed } from './types.js'

/** /compare mode:lounge: tus estadísticas del Lounge frente a las de otro jugador, en las mesas que habéis jugado juntos o, si no hay ninguna, en general */

/** `id` = id del jugador en el Lounge (hace falta para distinguir compañeros de rivales) */
export type LoungeSide = { name: string; summary: LoungeSummary; id?: number }

/** Qué eventos se comparan: todos en los que están los dos, solo en los que sois del mismo equipo o solo en los que sois rivales */
export type Relation = 'both' | 'team' | 'opponents'

const MIN = 60_000
/** Dos cambios son de la misma mesa si son del mismo tier y número de equipos y de la misma hora (como al buscar el MMR de un compañero) */
const SAME_TABLE_MS = 2 * MIN

const tablesOf = (changes: LoungeChange[]) =>
  changes.filter((c) => c.reason === 'Table').sort((a, b) => a.time.localeCompare(b.time) || a.changeId - b.changeId)

/** Mesas en las que han jugado los dos (como compañeros o rivales), emparejadas: la de A y la de B de cada una, de más antigua a más reciente */
export function sharedTables(a: LoungeChange[], b: LoungeChange[], relation: Relation = 'both', ids?: { a: number; b: number }): { a: LoungeChange; b: LoungeChange }[] {
  const used = new Set<number>()
  const out: { a: LoungeChange; b: LoungeChange }[] = []
  const bTables = tablesOf(b)
  for (const ta of tablesOf(a)) {
    const at = Date.parse(ta.time)
    const match = bTables.find((tb) => !used.has(tb.changeId) && tb.tier === ta.tier && tb.numTeams === ta.numTeams && Math.abs(Date.parse(tb.time) - at) <= SAME_TABLE_MS)
    if (match) {
      used.add(match.changeId)
      // Compañeros = el otro figura entre tus compañeros de equipo (o tú entre los suyos)
      const mates = !!ids && (ta.partnerIds.includes(ids.b) || match.partnerIds.includes(ids.a))
      if (relation === 'both' || (relation === 'team' ? mates : !mates)) out.push({ a: ta, b: match })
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

const LABELS: Record<BotLang, Record<'mmr' | 'peak' | 'events' | 'wins' | 'avg' | 'rank' | 'net' | 'kind', string>> = {
  en: { mmr: 'MMR', peak: 'Peak MMR', events: 'Events', wins: 'Win rate', avg: 'Avg score', rank: 'Avg rank', net: 'MMR ±', kind: 'Lounge' },
  es: { mmr: 'MMR', peak: 'MMR máximo', events: 'Eventos', wins: '% de victorias', avg: 'Media de puntos', rank: 'Puesto medio', net: 'MMR ±', kind: 'Lounge' },
}

const fixed = (n: number | null, digits = 1) => (n === null ? '–' : n.toFixed(digits))
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
const higher = (x: number | null, y: number | null): 'a' | 'b' | null => (x === null || y === null || x === y ? null : x > y ? 'a' : 'b')
const lower = (x: number | null, y: number | null): 'a' | 'b' | null => (x === null || y === null || x === y ? null : x < y ? 'a' : 'b')

export type LoungeCompareModel = CompareCardData & { together: boolean; /** MMR actual de quien compara, para el color del mensaje */ mmrA: number | null }

/**
 * Lo que se compara: los eventos en los que han estado los dos o, si no hay ninguno, los de cada uno en general. `events` limita a los
 * últimos N de cada uno (de los compartidos, si los hay). null si alguno no tiene eventos con ese límite.
 */
export function loungeCompareModel(a: LoungeSide, b: LoungeSide, lang: BotLang, events?: number, relation: Relation = 'both'): LoungeCompareModel | null {
  const take = <T>(rows: T[]) => (events ? rows.slice(-events) : rows)
  const ids = a.id !== undefined && b.id !== undefined ? { a: a.id, b: b.id } : undefined
  const shared = take(sharedTables(a.summary.changes, b.summary.changes, relation, ids))
  // Si se pide solo compañeros o solo rivales no se cae a las estadísticas generales: sin eventos así, no hay comparación
  if (relation !== 'both' && shared.length === 0) return null
  const together = shared.length > 0
  const rowsA = together ? shared.map((s) => s.a) : take(tablesOf(a.summary.changes))
  const rowsB = together ? shared.map((s) => s.b) : take(tablesOf(b.summary.changes))
  if (rowsA.length === 0 || rowsB.length === 0) return null

  const la = lineOf(rowsA)
  const lb = lineOf(rowsB)
  const peakOf = (s: LoungeSide) => Math.max(s.summary.maxMmr ?? 0, ...s.summary.changes.map((c) => c.newMmr))
  const mmrOf = (s: LoungeSide) => s.summary.mmr ?? s.summary.changes.at(-1)?.newMmr ?? null
  const L = LABELS[lang]

  const last = events ? msg(lang, 'compareLoungeLast', { n: events }) : ''
  const togetherKey = relation === 'team' ? 'compareLoungeTeam' : relation === 'opponents' ? 'compareLoungeOpp' : 'compareLoungeTogether'
  const scope = (together ? msg(lang, togetherKey, { n: shared.length }) : msg(lang, 'compareLoungeGeneral')) + last
  // Con eventos compartidos: en cuántos hizo más puntos cada uno
  const outscore = (x: 'a' | 'b') => {
    const y = x === 'a' ? 'b' : 'a'
    return shared.filter((s) => s[x].score !== null && s[y].score !== null && (s[x].score as number) > (s[y].score as number)).length
  }
  const outscored = together ? msg(lang, 'compareLoungeOutscored', { a: a.name, b: b.name, aWins: outscore('a'), bWins: outscore('b'), total: shared.length }) : ''
  // Como compañeros: lo que habéis ganado o perdido entre los dos y el resultado del equipo
  const teamWins = shared.filter((s) => s.a.delta > 0).length
  const combined = relation === 'team' ? msg(lang, 'compareLoungeCombined', { w: teamWins, l: shared.length - teamWins, mmr: signed(la.net + lb.net) }) : ''
  const note = [combined, outscored].filter(Boolean).join('\n')
  const ma = mmrOf(a)
  const mb = mmrOf(b)
  // Todo lo que es MMR va del color del rango que le corresponde a esa cifra
  const rankColor = (mmr: number | null) => (mmr === null || mmr <= 0 ? undefined : rankOfMmr(mmr).color)
  return {
    together,
    mmrA: ma,
    nameA: a.name,
    nameB: b.name,
    colorA: rankColor(ma),
    colorB: rankColor(mb),
    kind: L.kind,
    scope,
    overall: msg(lang, 'compareOverall'),
    rows: [
      { label: L.mmr, a: String(ma ?? '–'), b: String(mb ?? '–'), better: higher(ma, mb), colorA: rankColor(ma), colorB: rankColor(mb) },
      { label: L.peak, a: String(peakOf(a) || '–'), b: String(peakOf(b) || '–'), better: higher(peakOf(a), peakOf(b)), colorA: rankColor(peakOf(a)), colorB: rankColor(peakOf(b)) },
      { label: L.events, a: String(la.tables), b: String(lb.tables), better: null },
      { label: L.wins, a: `${la.winRate}%`, b: `${lb.winRate}%`, better: higher(la.winRate, lb.winRate) },
      { label: L.avg, a: fixed(la.avgScore), b: fixed(lb.avgScore), better: higher(la.avgScore, lb.avgScore) },
      { label: L.rank, a: fixed(la.avgRank), b: fixed(lb.avgRank), better: lower(la.avgRank, lb.avgRank) },
      { label: L.net, a: signed(la.net), b: signed(lb.net), better: higher(la.net, lb.net) },
    ],
    note,
    lists: [],
  }
}

export type LoungeCompareEmbedOptions = {
  aId: number
  bId: number
  events: number | undefined
  relation?: Relation
  design?: string
  lang: BotLang
  siteUrl: string
  /** Cambia con el tiempo para que Discord no enseñe una imagen guardada de antes */
  version: string
}

/** El mensaje: una línea de texto por si la imagen no se ve y la tarjeta (la dibuja api/table con kind=compare) */
export function loungeCompareEmbed(model: LoungeCompareModel, o: LoungeCompareEmbedOptions): Embed {
  const params = new URLSearchParams({ kind: 'compare', m: 'lounge', l: String(o.aId), o: String(o.bId), rel: o.relation ?? 'both', design: o.design ?? DEFAULT_CARD_DESIGN, lang: o.lang, v: o.version })
  if (o.events) params.set('events', String(o.events))
  return {
    title: `${model.nameA} vs ${model.nameB} · Lounge`,
    description: [model.scope, model.note].filter(Boolean).join('\n'),
    url: o.siteUrl,
    // El borde del mensaje es el color del rango actual de quien compara
    color: model.mmrA ? rankColorInt(model.mmrA) : 0x22e07f,
    image: { url: `${o.siteUrl}/api/table?${params.toString()}` },
    footer: { text: msg(o.lang, 'web') },
  }
}
