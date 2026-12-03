/*
 * Últimas mesas del Lounge de un jugador (/last del bot de Discord): una gráfica del MMR de los últimos N eventos (eje X = número de evento,
 * eje Y = MMR, la línea cambia de color con el rango) y debajo los 5 últimos con su tier, puntuación, puesto, cambio de MMR, MMR y media de
 * los compañeros. Salen de la API oficial del Lounge (lo que la web ya guarda en lounge_changes), así que no hace falta haberlas apuntado en
 * la web. Lo de wars y eventos sin verificar llegará con otros parámetros. Lógica pura + el dibujo de la tarjeta (canvasFactory.ts), así que
 * sirve en el servidor. Sus imports llevan .js por las funciones de Vercel.
 */
import { CARD_PAD, CARD_SCALE, CARD_W, SANS, cardBackground, cardEnv, cardFooter, cardHeader, fitted, lineChart, panel, panelTitle, text, tile } from './cardDraw.js'
import { makeCanvas } from './canvasFactory.js'
import { avgPlace, formatOf, type LoungeChange, type LoungeFormat } from './lounge.js'
import { LOUNGE_RANKS, rankOfMmr } from './loungeRanks.js'
import type { WarDesign } from './warDesign.js'

/** Mesas por defecto */
export const DEFAULT_LAST = 10
/** Máximo de eventos de /last_list (filas y puntos de la gráfica) para que se vea bien */
export const MAX_LAST_LIST = 20
/** La gráfica solo sale con pocos eventos: con más, la tabla ocupa el sitio y la gráfica queda apretada */
export const CHART_MAX_EVENTS = 5
export const RECENT_ROWS = MAX_LAST_LIST

export type LastEvent = {
  changeId: number
  /** ISO */
  date: string
  tier: string | null
  score: number | null
  /** Puesto del equipo en la mesa */
  rank: number | null
  /** Puesto individual entre todos los jugadores de la mesa, como si fuera FFA (null si no se sabe) */
  place: number | null
  delta: number
  newMmr: number
  /** Modo de juego: FFA, 2v2, 3v3, 4v4 o 6v6 (null si no se sabe) */
  mode: string | null
  /** Media de las puntuaciones de tus compañeros de equipo (null en las mesas sin equipos) */
  partnerAvg: number | null
}

export type LastSummary = {
  name: string
  /** MMR actual en el Lounge (null si no hay cuenta enlazada) */
  mmr: number | null
  /** Récord de MMR de la cuenta (null si no se sabe) */
  peak: number | null
  /** Mesas que tiene en total */
  total: number
  /** Las más recientes primero */
  events: LastEvent[]
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Cómo se llama cada formato de mesa de 12 jugadores: por el tamaño de los equipos */
const MODE_LABEL: Record<LoungeFormat, string> = { ffa: 'FFA', duo: '2v2', trio: '3v3', squad: '4v4', war: '6v6' }

/** Modo de juego de una mesa según su número de equipos (12 = FFA, 6 = 2v2, 4 = 3v3, 3 = 4v4, 2 = 6v6) */
export function modeOf(numTeams: number | null): string | null {
  const f = formatOf(numTeams)
  return f ? MODE_LABEL[f] : null
}

/** Las `count` últimas mesas del Lounge (más recientes primero) y cuántas hay en total; solo mesas, no bonus ni penalizaciones */
export function buildLastEvents(changes: LoungeChange[], count: number): { events: LastEvent[]; total: number; peak: number | null } {
  const tables = changes
    .filter((c) => c.reason === 'Table')
    .sort((a, b) => b.time.localeCompare(a.time) || b.changeId - a.changeId)
  const events = tables.slice(0, Math.max(1, count)).map(
    (c): LastEvent => ({
      changeId: c.changeId,
      date: c.time,
      tier: c.tier,
      score: c.score,
      rank: c.rank,
      place: typeof c.place === 'number' && c.place > 0 ? c.place : null,
      delta: c.delta,
      newMmr: c.newMmr,
      mode: modeOf(c.numTeams),
      partnerAvg: c.partnerScores.length > 0 ? round1(c.partnerScores.reduce((a, b) => a + b, 0) / c.partnerScores.length) : null,
    }),
  )
  return { events, total: tables.length, peak: changes.length ? Math.max(...changes.map((c) => c.newMmr)) : null }
}

/** Puesto individual medio de unos eventos ya montados, como si todos fueran FFA */
export const avgPlaceOf = (events: LastEvent[]): number | null => avgPlace(events.map((e) => ({ place: e.place }) as LoungeChange))

/** Textos de la tarjeta, ya en el idioma elegido */
export type LastCardLabels = {
  title: string
  subtitle: string
  /** «5 of 23» */
  shown: string
  /** Título de la gráfica: «MMR over the last 20 events» */
  history: string
  /** Nombre del eje X */
  /** Título de la tabla: «Last 5 events» */
  recent: string
  date: string
  tier: string
  mode: string
  score: string
  place: string
  /** Tu posición entre los 12 jugadores de la mesa */
  position: string
  change: string
  mmr: string
  partnersAvg: string
  /** Tarjetas de arriba: récord de MMR, puesto medio (como FFA) y MMR ganado en los eventos enseñados */
  peak: string
  avgRank: string
  net: string
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
const day = (iso: string) => iso.slice(0, 10)

const HEADER_H = 150
const GAP = 16
const CHART_H = 300
const STRIP_H = 104
const ROW_H = 52

export function drawLastCard(summary: LastSummary, labels: LastCardLabels, design: WarDesign): HTMLCanvasElement {
  const events = summary.events
  const recent = events.slice(0, RECENT_ROWS)
  const hasChart = events.length >= 2 && events.length <= CHART_MAX_EVENTS
  const tableH = 44 + 38 + recent.length * ROW_H + 14
  const H = HEADER_H + STRIP_H + GAP + (hasChart ? CHART_H + GAP : 0) + tableH + GAP + 44

  const canvas = makeCanvas(CARD_W * CARD_SCALE, H * CARD_SCALE)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D no disponible')
  ctx.scale(CARD_SCALE, CARD_SCALE)

  // El acento es el color del rango actual (o el de la última mesa si no hay cuenta)
  const mmr = summary.mmr ?? events[0]?.newMmr ?? null
  const env = cardEnv(ctx, design, mmr === null ? undefined : rankOfMmr(mmr).color)
  const { C, display } = env
  cardBackground(env, H)
  cardHeader(env, summary.name, labels.title, labels.subtitle, labels.shown)

  const x0 = CARD_PAD
  const innerW = CARD_W - CARD_PAD * 2
  let y = HEADER_H

  // Resumen de los eventos enseñados: récord de MMR, puesto medio (como si todas las mesas fueran FFA) y MMR ganado
  const stripW = (innerW - GAP * 2) / 3
  const net = events.reduce((a, e) => a + e.delta, 0)
  const peak = Math.max(summary.peak ?? 0, ...events.map((e) => e.newMmr))
  const strip: [string, string, string | undefined][] = [
    [labels.peak, peak > 0 ? String(peak) : '–', peak > 0 ? rankOfMmr(peak).color : undefined],
    [labels.avgRank, avgPlaceOf(events)?.toFixed(1) ?? '–', undefined],
    [labels.net, signed(net), net > 0 ? C.green : net < 0 ? C.red : undefined],
  ]
  strip.forEach(([label, value, color], i) => tile(env, x0 + i * (stripW + GAP), y, stripW, STRIP_H, label, value, '', color, true))
  y += STRIP_H + GAP

  // Gráfica del MMR: el primer punto es el evento más antiguo de los pedidos y el último, el más reciente
  if (hasChart) {
    const values = [...events].reverse().map((e) => e.newMmr)
    panel(env, x0, y, innerW, CHART_H)
    panelTitle(env, labels.history, x0 + 22, y + 32)
    lineChart(env, x0 + 12, y + 44, innerW - 24, CHART_H - 52, values, {
      numberedX: true,
      markPeak: String(Math.max(...values)),
      colorAt: (v) => rankOfMmr(v).color,
      bands: LOUNGE_RANKS.filter((r) => r.min > 0).map((r) => ({ value: r.min, label: r.name, color: r.color })),
    })
    y += CHART_H + GAP
  }

  // Los últimos eventos
  panel(env, x0, y, innerW, tableH)
  panelTitle(env, labels.recent, x0 + 22, y + 32)
  const colDate = x0 + 22
  const colTier = x0 + 185
  const colMode = x0 + 300
  const colScore = x0 + 530
  const colPosition = x0 + 640
  const colPlace = x0 + 745
  const colChange = x0 + 860
  const colMmr = x0 + 975
  const colAvg = x0 + 1100
  const headY = y + 74
  const head = `800 15px ${display}`
  text(env, labels.date.toUpperCase(), colDate, headY, head, C.muted)
  text(env, labels.tier.toUpperCase(), colTier, headY, head, C.muted)
  text(env, labels.mode.toUpperCase(), colMode, headY, head, C.muted)
  text(env, labels.score.toUpperCase(), colScore, headY, head, C.muted, 'right')
  text(env, labels.position.toUpperCase(), colPosition, headY, head, C.muted, 'right')
  text(env, labels.place.toUpperCase(), colPlace, headY, head, C.muted, 'right')
  text(env, labels.change.toUpperCase(), colChange, headY, head, C.muted, 'right')
  text(env, labels.mmr.toUpperCase(), colMmr, headY, head, C.muted, 'right')
  text(env, labels.partnersAvg.toUpperCase(), colAvg, headY, head, C.muted, 'right')
  ctx.fillStyle = C.line
  ctx.fillRect(x0 + 14, y + 84, innerW - 28, 1)

  recent.forEach((ev, i) => {
    const ry = y + 84 + i * ROW_H
    if (i > 0) {
      ctx.fillStyle = C.line
      ctx.globalAlpha = 0.6
      ctx.fillRect(x0 + 14, ry, innerW - 28, 1)
      ctx.globalAlpha = 1
    }
    const base = ry + ROW_H / 2 + 9
    text(env, day(ev.date), colDate, base, `500 20px ${SANS}`, C.muted)
    fitted(env, ev.tier ?? '–', colTier, base, 100, 700, 22, SANS, C.ink, 'left', 14)
    fitted(env, ev.mode ?? '–', colMode, base, 150, 700, 22, SANS, C.ink, 'left', 14)
    text(env, ev.score === null ? '–' : String(ev.score), colScore, base + 2, `800 30px ${display}`, C.ink, 'right')
    text(env, ev.place === null ? '–' : String(ev.place), colPosition, base + 2, `800 28px ${display}`, ev.place === 1 ? C.accent : C.ink, 'right')
    text(env, ev.rank ? `#${ev.rank}` : '–', colPlace, base + 2, `800 28px ${display}`, ev.rank === 1 ? C.accent : C.ink, 'right')
    text(env, signed(ev.delta), colChange, base + 2, `800 28px ${display}`, ev.delta > 0 ? C.green : ev.delta < 0 ? C.red : C.ink, 'right')
    text(env, String(ev.newMmr), colMmr, base + 2, `800 28px ${display}`, rankOfMmr(ev.newMmr).color, 'right')
    text(env, ev.partnerAvg === null ? '–' : ev.partnerAvg.toFixed(1), colAvg, base + 2, `800 28px ${display}`, ev.partnerAvg === null ? C.muted : C.ink, 'right')
  })

  cardFooter(env, y + tableH + GAP)
  return canvas
}
