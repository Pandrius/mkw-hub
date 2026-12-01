/*
 * Últimos eventos de Lounge verificados de un jugador (/last del bot de Discord): fecha, tier, puntuación, puesto en la mesa, cambio de
 * MMR y la posición de cada carrera. Solo cuentan los eventos que la web da por verificados (verify.ts); lo de wars y eventos sin
 * verificar llegará con otros parámetros. Lógica pura + el dibujo de la tarjeta (canvasFactory.ts), así que sirve en el servidor.
 * Sus imports llevan .js por las funciones de Vercel.
 */
import { CARD_PAD, CARD_SCALE, CARD_W, SANS, cardBackground, cardEnv, cardFooter, cardHeader, fitted, panel, panelTitle, text } from './cardDraw.js'
import { makeCanvas } from './canvasFactory.js'
import { rankOfMmr } from './loungeRanks.js'
import { eventDate } from './playedAt.js'
import { POINTS } from './scoring.js'
import { isVerified, type Verifiable } from './verify.js'
import { mixColors, type WarDesign } from './warDesign.js'

/** Carreras de un evento de Lounge */
export const LAST_RACES = 12
/** Eventos máximos por tarjeta */
export const MAX_LAST = 15
export const DEFAULT_LAST = 5

/** Evento tal como lo devuelve la consulta de la base de datos (solo los campos que se usan) */
export type RawLastEvent = Verifiable & {
  id: string
  created_at: string
  played_on: string | null
  lounge_tier: string | null
  event_players: { id: number; profile_id: string }[]
  event_races: { race_no: number; is_section: boolean; race_results: { player_id: number; position: number }[] }[]
}

/** Lo que dice la mesa oficial del Lounge enlazada con el evento */
export type LoungeTableInfo = { delta: number; newMmr: number; rank: number | null; tier: string | null }

export type LastEvent = {
  eventId: string
  /** ISO */
  date: string
  tier: string | null
  /** Posición del jugador en cada carrera (índice 0 = carrera 1); null si no corrió */
  positions: (number | null)[]
  /** Puntos de las carreras (15-12-10-9…) */
  score: number
  /** Mesa oficial del Lounge, si el evento está enlazado con una */
  table: LoungeTableInfo | null
}

export type LastSummary = {
  name: string
  /** MMR actual en el Lounge (null si no hay cuenta enlazada) */
  mmr: number | null
  /** Eventos de Lounge verificados que tiene en total */
  total: number
  /** Los más recientes primero */
  events: LastEvent[]
}

const pointsOf = (position: number) => POINTS[position - 1] ?? 0

/** Los `count` últimos eventos de Lounge verificados del jugador (más recientes primero) y cuántos tiene en total */
export function buildLastEvents(rows: RawLastEvent[], tables: Map<number, LoungeTableInfo>, count: number): { events: LastEvent[]; total: number } {
  const verified = rows
    .filter((e) => e.kind === 'lounge' && isVerified(e) && e.event_players.length > 0)
    .map((e) => ({ e, date: eventDate(e.created_at, e.played_on) }))
    .sort((a, b) => b.date.localeCompare(a.date))

  const events = verified.slice(0, Math.max(1, count)).map(({ e, date }): LastEvent => {
    const playerId = e.event_players[0].id
    const positions: (number | null)[] = Array.from({ length: LAST_RACES }, () => null)
    let score = 0
    for (const race of e.event_races) {
      const mine = race.race_results.find((r) => r.player_id === playerId)
      if (!mine) continue
      if (race.race_no >= 1 && race.race_no <= LAST_RACES) positions[race.race_no - 1] = mine.position
      score += pointsOf(mine.position)
    }
    const linked = e.lounge_change_id ? (tables.get(e.lounge_change_id) ?? null) : null
    return { eventId: e.id, date, tier: linked?.tier ?? e.lounge_tier, positions, score, table: linked }
  })
  return { events, total: verified.length }
}

/** Textos de la tarjeta, ya en el idioma elegido */
export type LastCardLabels = {
  title: string
  verified: string
  /** «5 of 23» */
  shown: string
  date: string
  tier: string
  score: string
  place: string
  change: string
  mmr: string
  races: string
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
const day = (iso: string) => iso.slice(0, 10)

const HEADER_H = 150
const ROW_H = 58
const CHIP_W = 32
const CHIP_GAP = 3

export function drawLastCard(summary: LastSummary, labels: LastCardLabels, design: WarDesign): HTMLCanvasElement {
  const rows = summary.events
  const panelH = 44 + 38 + rows.length * ROW_H + 14
  const H = HEADER_H + panelH + 16 + 44

  const canvas = makeCanvas(CARD_W * CARD_SCALE, H * CARD_SCALE)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D no disponible')
  ctx.scale(CARD_SCALE, CARD_SCALE)

  // El acento es el color del rango actual (o del último evento enlazado si no hay cuenta)
  const mmr = summary.mmr ?? rows.find((e) => e.table)?.table?.newMmr ?? null
  const env = cardEnv(ctx, design, mmr === null ? undefined : rankOfMmr(mmr).color)
  const { C, display } = env
  cardBackground(env, H)
  cardHeader(env, summary.name, labels.title, labels.verified, labels.shown)

  const x0 = CARD_PAD
  const y0 = HEADER_H
  const innerW = CARD_W - CARD_PAD * 2
  panel(env, x0, y0, innerW, panelH)
  panelTitle(env, labels.title, x0 + 22, y0 + 32)

  // Columnas: bordes izquierdos (fecha, tier, carreras) y derechos (el resto)
  const colDate = x0 + 22
  const colTier = x0 + 160
  const colScore = x0 + 330
  const colPlace = x0 + 420
  const colChange = x0 + 540
  const colMmr = x0 + 650
  const colRaces = x0 + 690

  const headY = y0 + 74
  const head = `800 15px ${display}`
  text(env, labels.date.toUpperCase(), colDate, headY, head, C.muted)
  text(env, labels.tier.toUpperCase(), colTier, headY, head, C.muted)
  text(env, labels.score.toUpperCase(), colScore, headY, head, C.muted, 'right')
  text(env, labels.place.toUpperCase(), colPlace, headY, head, C.muted, 'right')
  text(env, labels.change.toUpperCase(), colChange, headY, head, C.muted, 'right')
  text(env, labels.mmr.toUpperCase(), colMmr, headY, head, C.muted, 'right')
  text(env, labels.races.toUpperCase(), colRaces, headY, head, C.muted)
  ctx.fillStyle = C.line
  ctx.fillRect(x0 + 14, y0 + 84, innerW - 28, 1)

  rows.forEach((ev, i) => {
    const ry = y0 + 84 + i * ROW_H
    if (i > 0) {
      ctx.fillStyle = C.line
      ctx.globalAlpha = 0.6
      ctx.fillRect(x0 + 14, ry, innerW - 28, 1)
      ctx.globalAlpha = 1
    }
    const base = ry + ROW_H / 2 + 9
    const t = ev.table
    text(env, day(ev.date), colDate, base, `500 20px ${SANS}`, C.muted)
    fitted(env, ev.tier ?? '–', colTier, base, 100, 700, 22, SANS, C.ink, 'left', 14)
    text(env, String(ev.score), colScore, base + 2, `800 30px ${display}`, C.ink, 'right')
    text(env, t?.rank ? `#${t.rank}` : '–', colPlace, base + 2, `800 28px ${display}`, t?.rank === 1 ? C.accent : C.ink, 'right')
    text(env, t ? signed(t.delta) : '–', colChange, base + 2, `800 28px ${display}`, !t ? C.muted : t.delta > 0 ? C.green : t.delta < 0 ? C.red : C.ink, 'right')
    text(env, t ? String(t.newMmr) : '–', colMmr, base + 2, `800 28px ${display}`, t ? rankOfMmr(t.newMmr).color : C.muted, 'right')

    // Una casilla por carrera con la posición: más vistosa cuanto mejor
    ev.positions.forEach((pos, k) => {
      const cx = colRaces + k * (CHIP_W + CHIP_GAP)
      const cy = ry + (ROW_H - 34) / 2
      const strong = pos !== null && pos <= 3
      ctx.fillStyle = mixColors(C.surface2, C.accent, pos === null ? 0 : pos <= 3 ? 0.4 : pos <= 6 ? 0.14 : 0)
      ctx.fillRect(cx, cy, CHIP_W, 34)
      text(env, pos === null ? '–' : String(pos), cx + CHIP_W / 2, cy + 25, `800 ${strong ? 21 : 19}px ${display}`, pos === null ? C.muted : pos <= 6 ? C.ink : C.muted, 'center')
    })
  })

  cardFooter(env, y0 + panelH + 16)
  return canvas
}
