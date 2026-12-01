import { computeLoungeStats, type LoungeChange, type PartnerStats } from '../lounge.js'
import { msg, type BotLang } from './messages.js'
import type { Embed, EmbedField } from './types.js'

/** /stats en modo Lounge (lógica pura, sin Discord ni base de datos). Los datos son los de la pestaña Lounge de la web. */

const COLOR_LOUNGE = 0x22e07f

/** Cuenta del Lounge enlazada y su historial completo de cambios de MMR */
export type LoungeSummary = {
  name: string
  /** Temporada actual de la cuenta */
  season: number
  mmr: number | null
  maxMmr: number | null
  overallRank: number | null
  totalPlayers: number | null
  rankName: string | null
  changes: LoungeChange[]
}

const code = (lines: string[]) => '```\n' + lines.join('\n') + '\n```'
const fixed = (n: number | null, digits = 1) => (n === null ? '–' : n.toFixed(digits))
const signed = (n: number | null, digits = 1) => (n === null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(digits)}`)
const LABEL = 13

/** Periodo pedido: sin indicar = temporada actual; 0 = todas las temporadas; N = esa temporada */
export function seasonScope(summary: LoungeSummary, requested: number | undefined): number | null {
  if (requested === 0) return null
  return requested ?? summary.season
}

/** Cambios del periodo y sus estadísticas; null si no hay ninguna mesa */
export function loungeStatsFor(summary: LoungeSummary, requested: number | undefined) {
  const season = seasonScope(summary, requested)
  const changes = season === null ? summary.changes : summary.changes.filter((c) => c.season === season)
  return { season, stats: computeLoungeStats(changes) }
}

export function loungeEmbed(summary: LoungeSummary, requested: number | undefined, lang: BotLang, siteUrl: string): Embed | null {
  const { season, stats } = loungeStatsFor(summary, requested)
  if (!stats) return null

  const row = (label: string, value: string) => `${label.padEnd(LABEL)}${value}`
  const rank =
    season === summary.season && summary.overallRank !== null
      ? row(msg(lang, 'loungeRank'), `#${summary.overallRank}${summary.totalPlayers ? ` / ${summary.totalPlayers}` : ''}${summary.rankName ? ` · ${summary.rankName}` : ''}`)
      : null
  const summaryLines = [
    row(msg(lang, 'loungeMmr'), `${stats.mmr}  (max ${stats.peak.mmr})`),
    ...(rank ? [rank] : []),
    row(msg(lang, 'loungeTables'), `${stats.tables} · ${stats.wins}-${stats.losses} (${stats.winRate}% ${msg(lang, 'loungeWinRate')})`),
    row(msg(lang, 'loungeNet'), signed(stats.net, 0)),
    row(msg(lang, 'loungeStreak'), `${stats.streak.current} (max ${stats.streak.best})`),
    ...(stats.lastTen
      ? [row(msg(lang, 'loungeLastTen'), `${stats.lastTen.wins}-${stats.lastTen.losses} · ${signed(stats.lastTen.gain, 0)} MMR · ${fixed(stats.lastTen.avgScore)}`)]
      : []),
    ...(stats.bestScore && stats.worstScore ? [row(msg(lang, 'loungeBestWorst'), `${stats.bestScore.score} / ${stats.worstScore.score}`)] : []),
  ]

  // Media, media de los compañeros (P.avg) y diferencia: todas las mesas, sin SQ y solo SQ
  const split = stats.partnerSplit
  const groups: { label: string; avg: number | null; partner: PartnerStats | null }[] = [
    { label: msg(lang, 'loungeAll'), avg: stats.avgScore, partner: split.all },
    { label: msg(lang, 'loungeNoSq'), avg: stats.noSqAvgScore, partner: split.lounge },
    { label: 'SQ', avg: stats.sqAvgScore, partner: split.sq },
  ].filter((g) => g.avg !== null || g.partner !== null)

  const col = (s: string, w: number) => s.padStart(w)
  const avgLines = [
    `${''.padEnd(8)}${col('Avg', 7)}${col('P.avg', 7)}${col('Diff', 7)}${col('N', 5)}`,
    ...groups.map(
      (g) => `${g.label.padEnd(8)}${col(fixed(g.avg), 7)}${col(fixed(g.partner?.avgPartnerScore ?? null), 7)}${col(signed(g.partner?.diff ?? null), 7)}${col(g.partner ? String(g.partner.tables) : '–', 5)}`,
    ),
  ]

  const mmrGroups = groups.filter((g) => g.partner?.avgPartnerMmr != null)
  const fields: EmbedField[] = [
    { name: msg(lang, 'loungeSummary'), value: code(summaryLines) },
    { name: msg(lang, 'loungeAverages'), value: code(avgLines) },
  ]
  if (mmrGroups.length > 0) {
    const mmrLines = [
      `${''.padEnd(8)}${col(msg(lang, 'loungePartners'), 12)}${col(msg(lang, 'loungeYou'), 7)}${col('N', 5)}`,
      ...mmrGroups.map((g) => `${g.label.padEnd(8)}${col(String(g.partner?.avgPartnerMmr), 12)}${col(String(g.partner?.avgOwnMmr ?? '–'), 7)}${col(String(g.partner?.mmrTables), 5)}`),
    ]
    fields.push({ name: msg(lang, 'loungePartnerMmr'), value: code(mmrLines) })
  }

  return {
    title: msg(lang, 'loungeTitle', { name: summary.name }),
    description: season === null ? msg(lang, 'loungeAllSeasons') : msg(lang, 'loungeSeason', { season }),
    url: siteUrl,
    color: COLOR_LOUNGE,
    fields,
    footer: { text: msg(lang, 'loungeNote') },
  }
}
