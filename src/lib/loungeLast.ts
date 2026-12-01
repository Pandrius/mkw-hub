/*
 * Últimas mesas del Lounge de un jugador (/last del bot de Discord): fecha, tier, puntuación, puesto en la mesa, cambio de MMR y MMR. Salen
 * de la API oficial del Lounge (lo que la web ya guarda en lounge_changes), así que no hace falta haberlas apuntado en la web; si el evento
 * sí está apuntado, además se enseña la posición de cada carrera. Lo de wars y eventos sin verificar llegará con otros parámetros.
 * Lógica pura + el dibujo de la tarjeta (canvasFactory.ts), así que sirve en el servidor. Sus imports llevan .js por las funciones de Vercel.
 */
import { CARD_PAD, CARD_SCALE, CARD_W, SANS, cardBackground, cardEnv, cardFooter, cardHeader, fitted, panel, panelTitle, text } from './cardDraw.js'
import { makeCanvas } from './canvasFactory.js'
import type { LoungeChange } from './lounge.js'
import { rankOfMmr } from './loungeRanks.js'
import { mixColors, type WarDesign } from './warDesign.js'

/** Carreras de un evento de Lounge */
export const LAST_RACES = 12
/** Mesas por defecto */
export const DEFAULT_LAST = 5
/** A partir de cuántas filas la tarjeta pasa a filas compactas (sin casillas de carreras) para que no sea gigantesca */
export const COMPACT_FROM = 30
/** Alto máximo de la imagen en píxeles: más allá, Discord la reduce tanto que no se lee. Se ajusta la resolución para no pasarse */
const MAX_IMAGE_PX = 8000

/** Evento apuntado en la web y enlazado con una mesa del Lounge (solo los campos que se usan) */
export type RawHubEvent = {
  lounge_change_id: number | null
  event_players: { id: number; profile_id: string }[]
  event_races: { race_no: number; race_results: { player_id: number; position: number }[] }[]
}

export type LastEvent = {
  changeId: number
  /** ISO */
  date: string
  tier: string | null
  score: number | null
  /** Puesto del equipo en la mesa */
  rank: number | null
  delta: number
  newMmr: number
  /** Puntuaciones de tus compañeros de equipo (vacío en las mesas sin equipos) */
  partnerScores: number[]
  /** Posición del jugador en cada carrera (índice 0 = carrera 1) si el evento está apuntado en la web; null si no */
  positions: (number | null)[] | null
}

export type LastSummary = {
  name: string
  /** MMR actual en el Lounge (null si no hay cuenta enlazada) */
  mmr: number | null
  /** Mesas que tiene en total */
  total: number
  /** Las más recientes primero */
  events: LastEvent[]
}

/** Posiciones carrera a carrera de los eventos apuntados en la web, por la mesa del Lounge a la que están enlazados */
export function hubPositions(rows: RawHubEvent[]): Map<number, (number | null)[]> {
  const out = new Map<number, (number | null)[]>()
  for (const e of rows) {
    if (e.lounge_change_id === null || e.event_players.length === 0) continue
    const playerId = e.event_players[0].id
    const positions: (number | null)[] = Array.from({ length: LAST_RACES }, () => null)
    for (const race of e.event_races) {
      const mine = race.race_results.find((r) => r.player_id === playerId)
      if (mine && race.race_no >= 1 && race.race_no <= LAST_RACES) positions[race.race_no - 1] = mine.position
    }
    out.set(e.lounge_change_id, positions)
  }
  return out
}

/** Las `count` últimas mesas del Lounge (más recientes primero) y cuántas hay en total; solo mesas, no bonus ni penalizaciones */
export function buildLastEvents(changes: LoungeChange[], positions: Map<number, (number | null)[]>, count: number): { events: LastEvent[]; total: number } {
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
      delta: c.delta,
      newMmr: c.newMmr,
      partnerScores: c.partnerScores,
      positions: positions.get(c.changeId) ?? null,
    }),
  )
  return { events, total: tables.length }
}

/** Textos de la tarjeta, ya en el idioma elegido */
export type LastCardLabels = {
  title: string
  subtitle: string
  /** «5 of 23» */
  shown: string
  date: string
  tier: string
  score: string
  place: string
  change: string
  mmr: string
  races: string
  partners: string
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
const day = (iso: string) => iso.slice(0, 10)

const HEADER_H = 150
const CHIP_W = 32
const CHIP_GAP = 3

export function drawLastCard(summary: LastSummary, labels: LastCardLabels, design: WarDesign): HTMLCanvasElement {
  const rows = summary.events
  const compact = rows.length > COMPACT_FROM
  const rowH = compact ? 40 : 58
  const panelH = 44 + 38 + rows.length * rowH + 14
  const H = HEADER_H + panelH + 16 + 44
  // Las listas largas se dibujan con menos resolución para que la imagen no pase de MAX_IMAGE_PX de alto
  const scale = Math.min(CARD_SCALE, MAX_IMAGE_PX / H)

  const canvas = makeCanvas(Math.round(CARD_W * scale), Math.round(H * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D no disponible')
  ctx.scale(scale, scale)

  // El acento es el color del rango actual (o el de la última mesa si no hay cuenta)
  const mmr = summary.mmr ?? rows[0]?.newMmr ?? null
  const env = cardEnv(ctx, design, mmr === null ? undefined : rankOfMmr(mmr).color)
  const { C, display } = env
  cardBackground(env, H)
  cardHeader(env, summary.name, labels.title, labels.subtitle, labels.shown)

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
  text(env, (compact ? labels.partners : labels.races).toUpperCase(), colRaces, headY, head, C.muted)
  ctx.fillStyle = C.line
  ctx.fillRect(x0 + 14, y0 + 84, innerW - 28, 1)

  const big = compact ? 24 : 30
  const mid = compact ? 22 : 28
  rows.forEach((ev, i) => {
    const ry = y0 + 84 + i * rowH
    if (i > 0) {
      ctx.fillStyle = C.line
      ctx.globalAlpha = 0.6
      ctx.fillRect(x0 + 14, ry, innerW - 28, 1)
      ctx.globalAlpha = 1
    }
    const base = ry + rowH / 2 + (compact ? 8 : 9)
    text(env, day(ev.date), colDate, base, `500 ${compact ? 18 : 20}px ${SANS}`, C.muted)
    fitted(env, ev.tier ?? '–', colTier, base, 100, 700, compact ? 20 : 22, SANS, C.ink, 'left', 14)
    text(env, ev.score === null ? '–' : String(ev.score), colScore, base + 2, `800 ${big}px ${display}`, C.ink, 'right')
    text(env, ev.rank ? `#${ev.rank}` : '–', colPlace, base + 2, `800 ${mid}px ${display}`, ev.rank === 1 ? C.accent : C.ink, 'right')
    text(env, signed(ev.delta), colChange, base + 2, `800 ${mid}px ${display}`, ev.delta > 0 ? C.green : ev.delta < 0 ? C.red : C.ink, 'right')
    text(env, String(ev.newMmr), colMmr, base + 2, `800 ${mid}px ${display}`, rankOfMmr(ev.newMmr).color, 'right')

    if (ev.positions && !compact) {
      // Evento apuntado en la web: una casilla por carrera con la posición, más vistosa cuanto mejor
      ev.positions.forEach((pos, k) => {
        const cx = colRaces + k * (CHIP_W + CHIP_GAP)
        const cy = ry + (rowH - 34) / 2
        const strong = pos !== null && pos <= 3
        ctx.fillStyle = mixColors(C.surface2, C.accent, pos === null ? 0 : pos <= 3 ? 0.4 : pos <= 6 ? 0.14 : 0)
        ctx.fillRect(cx, cy, CHIP_W, 34)
        text(env, pos === null ? '–' : String(pos), cx + CHIP_W / 2, cy + 25, `800 ${strong ? 21 : 19}px ${display}`, pos === null ? C.muted : pos <= 6 ? C.ink : C.muted, 'center')
      })
    } else if (ev.partnerScores.length > 0) {
      // Sin carreras apuntadas: lo que hicieron tus compañeros de equipo
      text(env, `${compact ? '' : `${labels.partners} `}${ev.partnerScores.join(' · ')}`, colRaces, base, `500 ${compact ? 18 : 20}px ${SANS}`, C.muted)
    }
  })

  cardFooter(env, y0 + panelH + 16)
  return canvas
}
