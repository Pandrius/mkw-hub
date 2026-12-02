/*
 * Tarjeta de estadísticas de PISTAS de un jugador (/stats mode:Tracks del bot de Discord): las mismas cifras que la web (puntos por war,
 * posición media, top 6, regularidad) y sus mejores y peores pistas con la placa de color de cada una. Cuántas se enseñan y si son
 * las mejores, las peores o las dos lo elige quien pide la tarjeta. Lógica pura + dibujo (canvasFactory.ts), así que sirve en el
 * servidor. Sus imports llevan .js por las funciones de Vercel.
 */
import { RAINBOW_STOPS, getTrack, getTrackPlateBackground, getTrackTextColor } from '../data/tracks.js'
import { CARD_PAD, CARD_SCALE, CARD_W, SANS, cardBackground, cardEnv, cardFooter, cardHeader, fitted, panel, panelTitle, text, tile, type CardEnv } from './cardDraw.js'
import { makeCanvas } from './canvasFactory.js'
import { MIN_TRACK_RACES, type PlayerAnalytics, type PlayerTrack } from './playerAnalytics.js'
import type { WarDesign } from './warDesign.js'

export type TracksShow = 'both' | 'best' | 'worst'
export const DEFAULT_TRACK_COUNT = 4
export const MAX_TRACK_COUNT = 15

export const asTracksShow = (v: unknown): TracksShow => (v === 'best' || v === 'worst' ? v : 'both')

/** Las `n` mejores pistas (por encima de su nivel general) y las `n` peores (por debajo), con las carreras mínimas de la web */
export function pickKeyTracks(tracks: PlayerTrack[], n: number): { strongest: PlayerTrack[]; weakest: PlayerTrack[] } {
  const ranked = tracks.filter((t) => t.races >= MIN_TRACK_RACES).sort((a, b) => b.rating - a.rating)
  const count = Math.max(1, Math.min(MAX_TRACK_COUNT, Math.floor(n)))
  return {
    strongest: ranked.filter((t) => t.rating > 0).slice(0, count),
    weakest: ranked
      .filter((t) => t.rating < 0)
      .reverse()
      .slice(0, count),
  }
}

/** Textos de la tarjeta, ya en el idioma elegido */
export type TracksCardLabels = {
  title: string
  /** Contexto de la derecha: «All events · War» */
  scope: string
  perWar: string
  avgPos: string
  top6: string
  consistency: string
  strongest: string
  weakest: string
  noKeyTracks: string
  races: string
  events: string
  median: string
  win: string
  podium: string
  ptsRace: string
  vsAvg: string
}

export type TracksCardOptions = { name: string; count: number; show: TracksShow }

const signed = (n: number, d = 1) => `${n > 0 ? '+' : ''}${n.toFixed(d)}`

const HEADER_H = 150
const GAP = 16
const TILE_H = 132
const ROW_H = 64

/** Placa de la pista: su color de fondo (el arcoíris en Rainbow Road) con la abreviatura en el color de letras de la web */
function drawPlate(env: CardEnv, track: PlayerTrack, x: number, y: number, w: number, h: number) {
  const { ctx } = env
  const info = getTrack(track.trackId)
  const bg = getTrackPlateBackground(info) ?? '#888888'
  if (info?.abbr === 'RR') {
    const g = ctx.createLinearGradient(x, y, x + w, y)
    RAINBOW_STOPS.forEach((c, i) => g.addColorStop(i / (RAINBOW_STOPS.length - 1), c))
    ctx.fillStyle = g
  } else ctx.fillStyle = bg
  ctx.fillRect(x, y, w, h)
  fitted(env, info?.abbr ?? track.trackId, x + w / 2, y + h / 2 + 8, w - 12, 800, 24, SANS, getTrackTextColor(info), 'center', 14)
}

function drawKeyPanel(env: CardEnv, labels: TracksCardLabels, x: number, y: number, w: number, h: number, title: string, rows: PlayerTrack[]) {
  const { C, ctx, display } = env
  panel(env, x, y, w, h)
  panelTitle(env, title, x + 22, y + 32)
  if (rows.length === 0) {
    text(env, labels.noKeyTracks, x + 22, y + 82, `500 20px ${SANS}`, C.muted)
    return
  }
  const right = x + w - 22
  rows.forEach((t, i) => {
    const ry = y + 48 + i * ROW_H
    if (i > 0) {
      ctx.fillStyle = C.line
      ctx.globalAlpha = 0.6
      ctx.fillRect(x + 14, ry, w - 28, 1)
      ctx.globalAlpha = 1
    }
    drawPlate(env, t, x + 22, ry + 10, 92, 42)
    const textX = x + 130
    const maxW = right - 100 - textX
    fitted(env, getTrack(t.trackId)?.name ?? t.trackId, textX, ry + 31, maxW, 700, 22, SANS, C.ink, 'left', 15)
    fitted(env, `${t.avgPoints.toFixed(1)} ${labels.ptsRace} · ${t.races} ${labels.races}`, textX, ry + 53, maxW, 500, 16, SANS, C.muted, 'left', 12)
    text(env, signed(t.delta), right, ry + 36, `800 30px ${display}`, t.delta > 0 ? C.green : t.delta < 0 ? C.red : C.ink, 'right')
    text(env, labels.vsAvg, right, ry + 56, `600 14px ${SANS}`, C.muted, 'right')
  })
}

export function drawTracksCard(a: PlayerAnalytics, labels: TracksCardLabels, design: WarDesign, o: TracksCardOptions): HTMLCanvasElement {
  const { strongest, weakest } = pickKeyTracks(a.tracks, o.count)
  const columns: { title: string; rows: PlayerTrack[] }[] = []
  if (o.show !== 'worst') columns.push({ title: labels.strongest, rows: strongest })
  if (o.show !== 'best') columns.push({ title: labels.weakest, rows: weakest })
  const rowCount = Math.max(1, ...columns.map((c) => c.rows.length))
  const panelH = 48 + rowCount * ROW_H + 10
  const H = HEADER_H + TILE_H + GAP + panelH + GAP + 50

  const canvas = makeCanvas(CARD_W * CARD_SCALE, H * CARD_SCALE)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D no disponible')
  ctx.scale(CARD_SCALE, CARD_SCALE)

  const env = cardEnv(ctx, design)
  const { C } = env
  cardBackground(env, H)
  cardHeader(env, o.name, labels.title, labels.scope, `${a.races} ${labels.races} · ${a.eventCount} ${labels.events}`)

  const innerW = CARD_W - CARD_PAD * 2
  const tileW = (innerW - GAP * 3) / 4
  const tiles: [string, string, string, string | undefined][] = [
    [labels.perWar, String(a.perWar), `${a.avgPoints.toFixed(2)} ${labels.ptsRace}`, C.accent],
    [labels.avgPos, a.avgPos.toFixed(2), `${labels.median} ${a.medianPos.toFixed(1)}`, undefined],
    [labels.top6, `${a.top6Rate}%`, `${labels.win} ${a.winRate}% · ${labels.podium} ${a.podiumRate}%`, undefined],
    [labels.consistency, `± ${a.sdPos.toFixed(1)}`, `${a.races} ${labels.races} · ${a.eventCount} ${labels.events}`, undefined],
  ]
  tiles.forEach(([label, value, sub, color], i) => tile(env, CARD_PAD + i * (tileW + GAP), HEADER_H, tileW, TILE_H, label, value, sub, color))

  const y = HEADER_H + TILE_H + GAP
  const panelW = (innerW - GAP * (columns.length - 1)) / columns.length
  columns.forEach((c, i) => drawKeyPanel(env, labels, CARD_PAD + i * (panelW + GAP), y, panelW, panelH, c.title, c.rows))

  cardFooter(env, y + panelH + GAP)
  return canvas
}
