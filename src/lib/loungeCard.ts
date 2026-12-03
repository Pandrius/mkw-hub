/*
 * Tarjeta de estadísticas del Lounge que el bot de Discord manda como imagen (/stats): MMR, mesas, historial de MMR, medias y la media
 * de los compañeros con y sin SQ. Los datos son los de la pestaña Lounge de la web (computeLoungeStats). Dibuja en un canvas
 * (canvasFactory.ts), así que sirve en el servidor. Sus imports llevan .js por las funciones de Vercel.
 */
import { CARD_PAD, CARD_SCALE, CARD_W, SANS, cardBackground, cardEnv, cardFooter, cardHeader, downsample, lineChart, panel, panelTitle, text, tile } from './cardDraw.js'
import { makeCanvas } from './canvasFactory.js'
import { avgPlace, computeLoungeStats, mmrSeries, type LoungeChange, type LoungeStats, type PartnerStats } from './lounge.js'
import { LOUNGE_RANKS, rankOfMmr } from './loungeRanks.js'
import type { WarDesign } from './warDesign.js'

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

/** Periodo pedido: sin indicar = temporada actual; 0 = todas las temporadas; N = esa temporada */
export function seasonScope(summary: LoungeSummary, requested: number | undefined): number | null {
  if (requested === 0) return null
  return requested ?? summary.season
}

/** Cambios del periodo y sus estadísticas; stats es null si no hay ninguna mesa */
export function loungeStatsFor(
  summary: LoungeSummary,
  requested: number | undefined,
  last?: number,
): { season: number | null; changes: LoungeChange[]; stats: LoungeStats | null } {
  // /last: solo las últimas `last` mesas de todas las temporadas (y lo que no es mesa, como bonus, desde la más antigua de ellas)
  if (last !== undefined) {
    const tables = summary.changes.filter((c) => c.reason === 'Table').sort((a, b) => b.time.localeCompare(a.time) || b.changeId - a.changeId)
    const picked = tables.slice(0, Math.max(1, last))
    const since = picked.length ? picked[picked.length - 1].time : ''
    const changes = summary.changes.filter((c) => (c.reason === 'Table' ? picked.includes(c) : c.time >= since))
    return { season: null, changes, stats: computeLoungeStats(changes) }
  }
  const season = seasonScope(summary, requested)
  const changes = season === null ? summary.changes : summary.changes.filter((c) => c.season === season)
  return { season, changes, stats: computeLoungeStats(changes) }
}

/** Textos de la tarjeta, ya en el idioma elegido */
export type LoungeCardLabels = {
  title: string
  season: string
  rank: string
  mmr: string
  tables: string
  net: string
  lastTen: string
  history: string
  averages: string
  all: string
  noSq: string
  /** Cabecera de la columna del puesto medio de cada fila */
  rankCol: string
  /** Récord de MMR */
  peak: string
  bestScore: string
  bestGain: string
  worstLoss: string
  avgRank: string
  max: string
  wins: string
  streak: string
}

const signed = (n: number | null, digits = 0) => (n === null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(digits)}`)
const fixed = (n: number | null, digits = 1) => (n === null ? '–' : n.toFixed(digits))
const day = (iso: string) => iso.slice(0, 10)

const HEADER_H = 150
const GAP = 16
const TILE_H = 132
const CHART_H = 280
const MINI_H = 104
const ROW_H = 42

type Row = { label: string; avg: number | null; partner: PartnerStats | null; rank: number | null }

/** Alto de la imagen: depende de las filas de la tabla de medias */
const cardHeight = (rows: number) => HEADER_H + TILE_H + GAP + CHART_H + GAP + (44 + 40 + rows * ROW_H + 12) + GAP + MINI_H + GAP + 50

export function drawLoungeCard(summary: LoungeSummary, requested: number | undefined, labels: LoungeCardLabels, design: WarDesign, last?: number): HTMLCanvasElement | null {
  const { season, changes, stats } = loungeStatsFor(summary, requested, last)
  if (!stats) return null

  const split = stats.partnerSplit
  // Puesto medio de cada fila como si todas las mesas fueran FFA: tu posición entre todos los jugadores, sin importar tu equipo
  const tablesOnly = changes.filter((c) => c.reason === 'Table')
  const rows: Row[] = ([
    { label: labels.all, avg: stats.avgScore, partner: split.all, rank: avgPlace(tablesOnly) },
    { label: labels.noSq, avg: stats.noSqAvgScore, partner: split.lounge, rank: avgPlace(tablesOnly.filter((t) => t.tier !== 'SQ')) },
    { label: 'SQ', avg: stats.sqAvgScore, partner: split.sq, rank: avgPlace(tablesOnly.filter((t) => t.tier === 'SQ')) },
  ] satisfies Row[]).filter((r) => r.avg !== null || r.partner !== null)

  const H = cardHeight(rows.length)
  const canvas = makeCanvas(CARD_W * CARD_SCALE, H * CARD_SCALE)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D no disponible')
  ctx.scale(CARD_SCALE, CARD_SCALE)
  // El acento de toda la tarjeta (nombre, marco, esquinas) es el color del rango del jugador, no el amarillo del diseño
  const rankColor = rankOfMmr(stats.mmr).color
  const env = cardEnv(ctx, design, rankColor)
  const { C, display } = env

  cardBackground(env, H)
  const rank =
    (last !== undefined || season === summary.season) && summary.overallRank !== null
      ? `${labels.rank} #${summary.overallRank}${summary.totalPlayers ? ` / ${summary.totalPlayers}` : ''}${summary.rankName ? ` · ${summary.rankName}` : ''}`
      : ''
  cardHeader(env, summary.name, labels.title, labels.season, rank)

  // Cifras destacadas
  const innerW = CARD_W - CARD_PAD * 2
  const tileW = (innerW - GAP * 3) / 4
  let y = HEADER_H
  const net = stats.net
  const tiles: [string, string, string, string | undefined][] = [
    // La cifra del MMR lleva el color de su rango en el Lounge
    [labels.mmr, String(stats.mmr), `${labels.max} ${stats.peak.mmr}`, rankColor],
    [labels.tables, String(stats.tables), `${stats.wins}-${stats.losses} · ${stats.winRate}% ${labels.wins}`, undefined],
    [labels.net, signed(net), `${labels.streak} ${stats.streak.current} (${labels.max} ${stats.streak.best})`, net > 0 ? C.green : net < 0 ? C.red : undefined],
    [
      labels.lastTen,
      stats.lastTen ? `${stats.lastTen.wins}-${stats.lastTen.losses}` : '–',
      stats.lastTen ? `${signed(stats.lastTen.gain)} MMR · ${fixed(stats.lastTen.avgScore)}` : '',
      undefined,
    ],
  ]
  tiles.forEach(([label, value, sub, color], i) => tile(env, CARD_PAD + i * (tileW + GAP), y, tileW, TILE_H, label, value, sub, color))
  y += TILE_H + GAP

  // Historial de MMR
  panel(env, CARD_PAD, y, innerW, CHART_H)
  panelTitle(env, labels.history, CARD_PAD + 22, y + 32)
  const points = mmrSeries(changes)
  text(env, `${stats.tables} ${labels.tables.toLowerCase()}`, CARD_PAD + innerW - 22, y + 32, `600 16px ${SANS}`, C.muted, 'right')
  const series = downsample(points, 220)
  lineChart(env, CARD_PAD + 12, y + 44, innerW - 24, CHART_H - 52, series.map((p) => p.mmr), {
    startLabel: day(points[0].time),
    endLabel: day(points[points.length - 1].time),
    markPeak: String(stats.peak.mmr),
    // La línea cambia de color al cruzar de rango, con una referencia a trazos donde empieza cada uno
    colorAt: (mmr) => rankOfMmr(mmr).color,
    bands: LOUNGE_RANKS.filter((r) => r.min > 0).map((r) => ({ value: r.min, label: r.name, color: r.color })),
  })
  y += CHART_H + GAP

  // Medias, media de los compañeros (P.avg) y puesto medio, con las columnas repartidas por todo el ancho
  const tableH = 44 + 40 + rows.length * ROW_H + 12
  panel(env, CARD_PAD, y, innerW, tableH)
  panelTitle(env, labels.averages, CARD_PAD + 22, y + 32)
  const right = CARD_PAD + innerW - 22
  const cols = [right - 680, right - 510, right - 340, right - 170, right] // Avg, P.avg, Diff, N, Avg rank (bordes derechos)
  const heads = ['Avg', 'P.avg', 'Diff', 'N', labels.rankCol]
  heads.forEach((h, i) => text(env, h.toUpperCase(), cols[i], y + 74, `800 15px ${display}`, C.muted, 'right'))
  ctx.fillStyle = C.line
  ctx.fillRect(CARD_PAD + 14, y + 84, innerW - 28, 1)
  rows.forEach((r, i) => {
    const ry = y + 84 + i * ROW_H
    if (i > 0) {
      ctx.fillStyle = C.line
      ctx.globalAlpha = 0.6
      ctx.fillRect(CARD_PAD + 14, ry, innerW - 28, 1)
      ctx.globalAlpha = 1
    }
    const base = ry + 30
    const p = r.partner
    text(env, r.label, CARD_PAD + 22, base, `700 22px ${SANS}`, C.ink)
    const num = (s: string, col: number, color: string = C.ink) => text(env, s, col, base + 1, `800 28px ${display}`, color, 'right')
    num(fixed(r.avg), cols[0])
    num(fixed(p?.avgPartnerScore ?? null), cols[1])
    num(p ? signed(p.diff, 1) : '–', cols[2], !p ? C.muted : p.diff > 0 ? C.green : p.diff < 0 ? C.red : C.ink)
    num(p ? String(p.tables) : '–', cols[3], C.muted)
    num(fixed(r.rank), cols[4])
  })
  y += tableH + GAP

  // Mejores y peores momentos
  const miniW = (innerW - GAP * 3) / 4
  const mini: [string, string, string | undefined][] = [
    [labels.bestScore, stats.bestScore && stats.worstScore ? `${stats.bestScore.score} / ${stats.worstScore.score}` : '–', undefined],
    [labels.bestGain, stats.bestGain ? signed(stats.bestGain.delta) : '–', stats.bestGain ? C.green : undefined],
    [labels.worstLoss, stats.worstLoss ? signed(stats.worstLoss.delta) : '–', stats.worstLoss ? C.red : undefined],
    // El récord de MMR, con el color de su rango
    [labels.peak, String(stats.peak.mmr), rankOfMmr(stats.peak.mmr).color],
  ]
  mini.forEach(([label, value, color], i) => tile(env, CARD_PAD + i * (miniW + GAP), y, miniW, MINI_H, label, value, '', color, true))
  y += MINI_H + GAP

  cardFooter(env, y)
  return canvas
}
