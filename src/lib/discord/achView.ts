import { TRACKS } from '../../data/tracks.js'
import { en } from '../../i18n/en.js'
import { es } from '../../i18n/es.js'
import { BIG_EVENT_POINTS, computeAchievements, isMaxed, LEGEND_EVENT_POINTS, REDEMPTION_FROM, type Glyph } from '../achievements.js'
import { computeBadges, EVENT_TIERS, RACE_TIERS, type Progress } from '../badges.js'
import type { TimedResult } from '../form.js'
import type { BotLang } from './messages.js'
import type { Embed } from './types.js'

/** /show_ach: progreso en un logro (desafío) o insignia de una persona, con los mismos niveles y textos que la web */

export type AchEntry = {
  /** id del logro (podiums, wins…) o de la insignia (races, events, explorer) */
  key: string
  kind: 'ach' | 'badge'
  /** Dibujo grabado en la medalla */
  glyph: Glyph
  thresholds: number[]
  single: boolean
  progress: Progress
  /** Conseguido del todo */
  maxed: boolean
}

const BADGE_KEYS = ['races', 'events', 'explorer'] as const
const BADGE_GLYPHS: Record<(typeof BADGE_KEYS)[number], Glyph> = { races: 'bars', events: 'flag', explorer: 'ring' }

/** Todos los logros e insignias de una persona a partir de sus carreras de eventos verificados */
export function achEntries(verifiedTimeline: TimedResult[]): AchEntry[] {
  const total = TRACKS.length
  const badges = computeBadges(verifiedTimeline, total)
  const badgeThresholds = { races: RACE_TIERS, events: EVENT_TIERS, explorer: [0.25, 0.5, 0.75, 1].map((f) => Math.ceil(total * f)) }
  const achievements = computeAchievements(verifiedTimeline, total).map(
    (a): AchEntry => ({ key: a.id, kind: 'ach', glyph: a.glyph, thresholds: a.thresholds, single: a.single, progress: { count: a.count, tier: a.tier, next: a.next }, maxed: isMaxed(a) }),
  )
  const badgeEntries = BADGE_KEYS.map(
    (k): AchEntry => ({ key: k, kind: 'badge', glyph: BADGE_GLYPHS[k], thresholds: badgeThresholds[k], single: false, progress: badges[k], maxed: badges[k].next === null }),
  )
  return [...achievements, ...badgeEntries]
}

const dict = (lang: BotLang) => (lang === 'es' ? es : en) as Record<string, string>

const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`))
const VARS = { big: BIG_EVENT_POINTS, legend: LEGEND_EVENT_POINTS, from: REDEMPTION_FROM, total: TRACKS.length }

export function achName(lang: BotLang, e: Pick<AchEntry, 'key' | 'kind'>): string {
  return dict(lang)[e.kind === 'ach' ? `ach.${e.key}.name` : `badge.${e.key}`] ?? e.key
}

function achDesc(lang: BotLang, e: Pick<AchEntry, 'key' | 'kind'>): string {
  return fill(dict(lang)[e.kind === 'ach' ? `ach.${e.key}.desc` : `badge.${e.key}Desc`] ?? '', VARS)
}

/** Nombre de un nivel: bronce…esmeralda y, en el rango de guerra, recluta…general */
export function tierName(lang: BotLang, e: Pick<AchEntry, 'key'>, tier: number): string {
  const d = dict(lang)
  return (e.key === 'warWins' ? d[`ach.warWins.rank.${tier}`] : d[`badge.tier.${tier}`]) ?? String(tier)
}

const TIER_COLORS = [0x7a7a7a, 0xcd7f32, 0xc0c0c0, 0xffd700, 0x7fe3e8, 0x2fd07a]

/** Cuánto del camino al siguiente nivel llevas (0-1); 1 si ya está al máximo */
function fraction(e: AchEntry): number {
  const next = e.progress.next
  if (next === null) return 1
  const prev = e.thresholds[e.progress.tier - 1] ?? 0
  return Math.max(0, Math.min(1, (e.progress.count - prev) / Math.max(1, next - prev)))
}

/**
 * El logro por defecto: el de mayor nivel y, a igualdad, el que más cerca está del siguiente. Los ya completados no cuentan
 * (salvo que todo esté completo).
 */
export function defaultEntry(entries: AchEntry[]): AchEntry {
  const open = entries.filter((e) => !e.maxed)
  return [...(open.length ? open : entries)].sort((a, b) => b.progress.tier - a.progress.tier || fraction(b) - fraction(a))[0]
}

/** Logro o insignia a partir de lo escrito (id o nombre, sin distinguir mayúsculas ni tildes); null si no hay uno claro */
export function findEntry(entries: AchEntry[], raw: string, lang: BotLang): AchEntry | null {
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
  const q = norm(raw)
  if (!q) return null
  const names = (e: AchEntry) => [norm(e.key), norm(achName('en', e)), norm(achName(lang, e))]
  const exact = entries.find((e) => names(e).includes(q))
  if (exact) return exact
  const partial = entries.filter((e) => names(e).some((n) => n.includes(q)))
  return partial.length === 1 ? partial[0] : null
}

/** Sugerencias del autocompletado: nombre localizado, valor = id */
export function achChoices(lang: BotLang, query: string): { name: string; value: string }[] {
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const q = norm(query.trim())
  const all = [
    ...Object.keys(en)
      .map((k) => /^ach\.(\w+)\.name$/.exec(k)?.[1])
      .filter((id): id is string => !!id)
      .map((id) => ({ key: id, kind: 'ach' as const })),
    ...BADGE_KEYS.map((key) => ({ key, kind: 'badge' as const })),
  ]
  return all
    .map((e) => ({ name: `${achName(lang, e)} (${e.kind === 'ach' ? (lang === 'es' ? 'logro' : 'achievement') : lang === 'es' ? 'insignia' : 'badge'})`.slice(0, 100), value: e.key }))
    .filter((c) => !q || norm(c.name).includes(q) || norm(c.value).includes(q))
    .slice(0, 25)
}

const BAR = 10
const bar = (f: number) => '▰'.repeat(Math.round(f * BAR)) + '▱'.repeat(BAR - Math.round(f * BAR))

/** Colores ANSI de Discord (bloques ```ansi) más parecidos al metal de cada nivel: sin nivel, bronce, plata, oro, platino, esmeralda */
const ANSI = ['30', '31', '37', '33', '36', '32']
const ESC = String.fromCharCode(27)
const paint = (tier: number, text: string, bold = true) => `${ESC}[${bold ? 1 : 0};${ANSI[Math.min(tier, 5)]}m${text}${ESC}[0m`
const ansiBlock = (lines: string[]) => '```ansi\n' + lines.join('\n') + '\n```'

/** Imagen de la medalla (la misma de la web) con su nivel, dibujada por api/table */
export function medalImageUrl(siteUrl: string, e: Pick<AchEntry, 'key' | 'glyph' | 'progress'>): string {
  const kind = e.key === 'legendEvent' ? 'ruby' : e.key === 'allAchievements' ? 'legend' : 'metal'
  const params = new URLSearchParams({ kind: 'medal', g: e.glyph, t: String(Math.min(e.progress.tier, 5)), m: kind })
  return `${siteUrl}/api/table?${params.toString()}`
}

export function achEmbed(lang: BotLang, who: string, e: AchEntry, siteUrl: string): Embed {
  const { count, tier, next } = e.progress
  const f = fraction(e)
  const es = lang === 'es'
  const tierLabel = tier === 0 && e.key !== 'warWins' ? (es ? 'Sin nivel' : 'No tier') : tierName(lang, e, tier)
  const nextLabel = next === null ? null : tierName(lang, e, e.single ? SINGLE_NEXT : tier + 1)
  const progress =
    next === null
      ? es
        ? `**${count}** · nivel máximo`
        : `**${count}** · max level`
      : `${bar(f)} **${count}** / ${next} (${Math.floor(f * 100)} %)\n${
          es ? `Te faltan **${next - count}** para ${nextLabel}` : `**${next - count}** to go for ${nextLabel}`
        }`
  // Escalera de niveles: cada nivel con el color de su metal (gris si aún no se tiene)
  const ladder = e.thresholds.map((t, i) => {
    const lvl = e.single ? SINGLE_NEXT : i + 1
    const got = tier >= i + 1
    return `${got ? '✔' : '·'} ${paint(got ? lvl : 0, tierName(lang, e, lvl), got)} · ${t}`
  })
  return {
    title: `${achName(lang, e)} · ${who}`,
    description: achDesc(lang, e),
    url: siteUrl,
    color: TIER_COLORS[Math.min(tier, 5)],
    thumbnail: { url: medalImageUrl(siteUrl, e) },
    fields: [
      { name: es ? 'Nivel' : 'Level', value: ansiBlock([paint(tier, tierLabel)]), inline: true },
      { name: es ? 'Progreso' : 'Progress', value: progress },
      { name: es ? 'Niveles' : 'Tiers', value: ansiBlock(ladder) },
    ],
    footer: { text: es ? 'Solo cuentan los eventos verificados' : 'Only verified events count' },
  }
}

/** Los logros de una sola vez se cuentan como platino al lograrlos (nivel 4) */
const SINGLE_NEXT = 4
