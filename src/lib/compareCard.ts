/*
 * Tarjeta de comparación de dos jugadores (/compare del bot de Discord), con el mismo diseño que las de estadísticas: cabecera con los
 * nombres, un panel con las cifras de cada uno enfrentadas (la mejor resaltada) y, en las pistas, dos listas con dónde va mejor cada
 * uno. Dibuja en un canvas (canvasFactory.ts), así que sirve en el servidor. Sus imports llevan .js por las funciones de Vercel.
 */
import { CARD_PAD, CARD_SCALE, CARD_W, SANS, cardBackground, cardEnv, cardFooter, cardHeader, fitted, panel, panelTitle, text } from './cardDraw.js'
import { makeCanvas } from './canvasFactory.js'
import type { WarDesign } from './warDesign.js'

export type CompareRow = {
  label: string
  a: string
  b: string
  /** Quién va mejor en esta fila (null = no se puntúa) */
  better: 'a' | 'b' | null
  /** Colores propios de cada cifra (el del rango, en las de MMR); sin indicar, el de acento o el apagado según quién gana */
  colorA?: string
  colorB?: string
}
export type CompareList = { /** A quién pertenece la lista (su color) */ side: 'a' | 'b'; title: string; rows: { label: string; own: string; other: string; gain: string }[] }

export type CompareCardData = {
  nameA: string
  nameB: string
  /** Color de cada nombre (el del rango actual de cada uno en el Lounge); sin indicar, acento y color del rival */
  colorA?: string
  colorB?: string
  /** Arriba a la derecha: «Lounge» o «Tracks» y, debajo, a qué se refiere («Events you both played in: 12») */
  kind: string
  scope: string
  /** Título del panel de cifras */
  overall: string
  rows: CompareRow[]
  /** Frases de debajo de las cifras (en cuántos eventos o pistas gana cada uno, lo ganado entre los dos…), una por línea */
  note: string
  /** Pistas donde va mejor cada uno (vacío en la comparación del Lounge) */
  lists: CompareList[]
}

const HEADER_H = 150
const GAP = 16
const ROW_H = 62
const LIST_ROW_H = 48

export function drawCompareCard(data: CompareCardData, design: WarDesign): HTMLCanvasElement {
  const lists = data.lists.filter((l) => l.rows.length > 0)
  const listRows = Math.max(0, ...lists.map((l) => l.rows.length))
  const noteLines = data.note ? data.note.split('\n') : []
  const statsH = 44 + 56 + data.rows.length * ROW_H + (noteLines.length ? 22 + noteLines.length * 30 : 14)
  const listsH = lists.length ? 56 + listRows * LIST_ROW_H + 14 : 0
  const H = HEADER_H + statsH + (lists.length ? GAP + listsH : 0) + GAP + 44

  const canvas = makeCanvas(CARD_W * CARD_SCALE, H * CARD_SCALE)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D no disponible')
  ctx.scale(CARD_SCALE, CARD_SCALE)
  const env = cardEnv(ctx, design)
  const { C, display } = env
  cardBackground(env, H)
  cardHeader(env, `${data.nameA} vs ${data.nameB}`, data.kind, '', data.scope)

  const innerW = CARD_W - CARD_PAD * 2
  const cx = CARD_W / 2
  let y = HEADER_H

  // Cifras enfrentadas: A a la izquierda con el acento, B a la derecha con el color del rival, la etiqueta en el centro
  panel(env, CARD_PAD, y, innerW, statsH)
  panelTitle(env, data.overall, CARD_PAD + 22, y + 32)
  const left = cx - 260
  const right = cx + 260
  fitted(env, data.nameA, left, y + 80, 380, 800, 26, display, data.colorA ?? C.accent, 'right', 16)
  fitted(env, data.nameB, right, y + 80, 380, 800, 26, display, data.colorB ?? C.away, 'left', 16)
  ctx.fillStyle = C.line
  ctx.fillRect(CARD_PAD + 14, y + 92, innerW - 28, 1)
  data.rows.forEach((r, i) => {
    const ry = y + 92 + i * ROW_H
    if (i > 0) {
      ctx.fillStyle = C.line
      ctx.globalAlpha = 0.6
      ctx.fillRect(CARD_PAD + 14, ry, innerW - 28, 1)
      ctx.globalAlpha = 1
    }
    const base = ry + 42
    fitted(env, r.label, cx, base - 4, 300, 700, 21, SANS, C.muted, 'center', 14)
    // Lo mejor de cada fila en su color; lo peor, más apagado
    const tone = (side: 'a' | 'b') => (side === 'a' ? r.colorA : r.colorB) ?? (r.better === null ? C.ink : r.better === side ? (side === 'a' ? C.accent : C.away) : C.muted)
    fitted(env, r.a, left, base + 2, 400, 900, 36, display, tone('a'), 'right', 22)
    fitted(env, r.b, right, base + 2, 400, 900, 36, display, tone('b'), 'left', 22)
  })
  noteLines.forEach((line, i) => fitted(env, line, cx, y + statsH - 14 - (noteLines.length - 1 - i) * 30, innerW - 60, 600, 20, SANS, C.muted, 'center', 14))
  y += statsH + GAP

  // Pistas: dónde va mejor cada uno, con su media, la del otro y lo que le saca (siempre con +)
  if (lists.length) {
    const w = (innerW - GAP * (lists.length - 1)) / lists.length
    lists.forEach((l, i) => {
      const x = CARD_PAD + i * (w + GAP)
      panel(env, x, y, w, listsH)
      fitted(env, l.title, x + 22, y + 34, w - 44, 800, 17, display, C.muted, 'left', 12)
      ctx.fillStyle = C.line
      ctx.fillRect(x + 14, y + 46, w - 28, 1)
      l.rows.forEach((r, k) => {
        const base = y + 46 + k * LIST_ROW_H + 33
        text(env, r.label, x + 22, base, `700 22px ${SANS}`, C.ink)
        text(env, r.own, x + w - 250, base + 1, `800 26px ${display}`, l.side === 'a' ? C.accent : C.away, 'right')
        text(env, r.other, x + w - 140, base + 1, `800 26px ${display}`, C.muted, 'right')
        text(env, r.gain, x + w - 22, base + 1, `800 26px ${display}`, C.green, 'right')
      })
    })
    y += listsH + GAP
  }

  cardFooter(env, y - 4)
  return canvas
}
