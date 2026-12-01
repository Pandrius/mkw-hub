/*
 * Piezas de dibujo para las tarjetas de estadísticas (Lounge, pistas…) que el bot de Discord manda como imagen: panel, cifra
 * destacada, texto que se ajusta y gráfica de línea. Usan la misma paleta y tipografías que las imágenes de las tablas
 * (warDesign.ts), así que los diseños (`design`) valen igual. No tocan nada del navegador: el canvas sale de canvasFactory.ts.
 * Sus imports llevan .js por las funciones de Vercel.
 */
import { fitText } from './textFit.js'
import { mixColors, PRESET_STYLE, resolvePalette, type Palette, type WarDesign } from './warDesign.js'

type Ctx = CanvasRenderingContext2D

export const CARD_W = 1200
export const CARD_PAD = 32
export const CARD_SCALE = 2

export const SANS = 'Barlow, "Noto Sans", system-ui, sans-serif'
export const MONO = '"JetBrains Mono", "Noto Sans", ui-monospace, monospace'
const DISPLAY_SANS = '"Big Shoulders Display", Barlow, "Noto Sans", sans-serif'
const DISPLAY_SERIF = '"Bodoni Moda", "Noto Sans", Didot, Georgia, serif'

/** Contexto de dibujo de una tarjeta: el canvas, la paleta del diseño y la tipografía de los números y títulos */
export type CardEnv = { ctx: Ctx; C: Palette; display: string; elegant: boolean }

/** `accent` sustituye el color de acento del diseño (nombre, marco, esquinas…): el Lounge lo usa para el color del rango del jugador */
export function cardEnv(ctx: Ctx, design: WarDesign, accent?: string): CardEnv {
  const elegant = PRESET_STYLE[design.preset] === 'elegant'
  const C = resolvePalette(design)
  return { ctx, C: accent ? { ...C, accent } : C, display: elegant ? DISPLAY_SERIF : DISPLAY_SANS, elegant }
}

export function text(env: CardEnv, s: string, x: number, y: number, font: string, color: string | CanvasGradient, align: CanvasTextAlign = 'left') {
  env.ctx.font = font
  env.ctx.fillStyle = color
  env.ctx.textAlign = align
  env.ctx.fillText(s, x, y)
}

/** Texto que se encoge hasta `minSize` y, si aun así no cabe, se recorta con «…» */
export function fitted(env: CardEnv, s: string, x: number, y: number, maxWidth: number, weight: number, size: number, family: string, color: string | CanvasGradient, align: CanvasTextAlign = 'left', minSize = size) {
  const { ctx } = env
  let px = size
  ctx.font = `${weight} ${px}px ${family}`
  while (px > minSize && ctx.measureText(s).width > maxWidth) {
    px -= 2
    ctx.font = `${weight} ${px}px ${family}`
  }
  text(env, fitText(s, maxWidth, (t) => ctx.measureText(t).width), x, y, ctx.font, color, align)
}

/** Texto con espacio extra entre letras */
export function spaced(env: CardEnv, s: string, x: number, y: number, font: string, color: string, spacing: number, align: CanvasTextAlign = 'left') {
  const { ctx } = env
  ctx.font = font
  ctx.fillStyle = color
  ctx.textAlign = 'left'
  const chars = [...s]
  const total = chars.reduce((sum, ch) => sum + ctx.measureText(ch).width + spacing, -spacing)
  let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x
  for (const ch of chars) {
    ctx.fillText(ch, cx, y)
    cx += ctx.measureText(ch).width + spacing
  }
}

/** Fondo de toda la tarjeta, con el resplandor del acento en el diseño elegante y un marco fino alrededor */
export function cardBackground(env: CardEnv, height: number) {
  const { ctx, C, elegant } = env
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, CARD_W, height)
  if (elegant) {
    const g = ctx.createRadialGradient(CARD_W / 2, height * 0.1, 40, CARD_W / 2, height * 0.1, height * 0.9)
    g.addColorStop(0, C.accent + '30')
    g.addColorStop(1, C.accent + '00')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, CARD_W, height)
    ctx.strokeStyle = mixColors(C.accent, '#ffffff', 0.2)
    ctx.lineWidth = 2
    ctx.strokeRect(14, 14, CARD_W - 28, height - 28)
  } else {
    // Franja del acento arriba, como en las tablas
    ctx.fillStyle = C.accent
    ctx.fillRect(0, 0, CARD_W, 8)
  }
}

/** Panel plano con borde (con esquinas en el elegante) */
export function panel(env: CardEnv, x: number, y: number, w: number, h: number) {
  const { ctx, C, elegant } = env
  ctx.fillStyle = C.surface
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = C.line
  ctx.lineWidth = elegant ? 1 : 2
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2)
  if (elegant) {
    ctx.strokeStyle = C.accent
    ctx.lineWidth = 2
    const len = 12
    for (const [cx, cy, dx, dy] of [[x + 1, y + 1, 1, 1], [x + w - 1, y + 1, -1, 1], [x + 1, y + h - 1, 1, -1], [x + w - 1, y + h - 1, -1, -1]] as const) {
      ctx.beginPath()
      ctx.moveTo(cx + dx * len, cy)
      ctx.lineTo(cx, cy)
      ctx.lineTo(cx, cy + dy * len)
      ctx.stroke()
    }
  }
}

/** Título pequeño de un panel: letras separadas, en mayúsculas y con el color apagado */
export function panelTitle(env: CardEnv, s: string, x: number, y: number) {
  spaced(env, s.toUpperCase(), x, y, `800 15px ${env.display}`, env.C.muted, 3)
}

/** Cifra destacada con su etiqueta arriba y una línea de contexto abajo */
export function tile(env: CardEnv, x: number, y: number, w: number, h: number, label: string, value: string, sub: string, valueColor?: string, compact = false) {
  const { C, display } = env
  panel(env, x, y, w, h)
  panelTitle(env, label, x + 22, y + 32)
  // Compacto: cifra más pequeña y sin línea de contexto
  fitted(env, value, x + 22, compact ? y + 82 : y + 92, w - 44, 900, compact ? 46 : 64, display, valueColor ?? C.ink, 'left', compact ? 26 : 32)
  if (sub && !compact) fitted(env, sub, x + 22, y + h - 20, w - 44, 600, 17, SANS, C.muted, 'left', 12)
}

/** Línea de una serie con área bajo ella; los ticks del eje salen redondos */
export function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1
  const raw = span / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow
  const ticks: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(Math.round(v * 1000) / 1000)
  return ticks
}

export type LineChartOptions = {
  /** Texto bajo el eje en cada extremo (p. ej. las fechas) */
  startLabel?: string
  endLabel?: string
  /** Marca y etiqueta el punto más alto */
  markPeak?: string
  /** Color de la línea según el valor (p. ej. el del rango); sin él, el del acento. Cada tramo toma el color de su valor medio */
  colorAt?: (value: number) => string
  /** Líneas de referencia a trazos con su etiqueta (p. ej. donde empieza cada rango), solo las que caen dentro de la gráfica */
  bands?: { value: number; label: string; color: string }[]
  /** Eje X numérico: cada punto es el número 1, 2, 3… (p. ej. el número de evento) y se rotulan el primero, el último y los redondos entre medias */
  numberedX?: boolean
}

/** Saltos redondos entre números rotulados de un eje X (de menor a mayor) */
const X_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]

/**
 * Números que se rotulan en un eje X de 1 a `n`: el 1, el n y los múltiplos de un salto redondo (el menor que deja `minGap` puntos entre
 * rótulos), así salen tantos números como caben sin pegarse. Con pocos puntos, todos.
 */
export function xAxisTicks(n: number, minGap: number): number[] {
  const step = X_STEPS.find((s) => s >= minGap) ?? X_STEPS[X_STEPS.length - 1]
  const wanted = [...new Set([1, ...Array.from({ length: Math.floor(n / step) }, (_, i) => (i + 1) * step), n])].sort((x, y) => x - y)
  const kept: number[] = []
  for (const t of wanted) if (kept.length === 0 || t - kept[kept.length - 1] >= minGap) kept.push(t)
  // El último siempre se rotula: si queda pegado al anterior, es el anterior el que cede
  if (kept[kept.length - 1] !== n) {
    if (kept.length > 1 && n - kept[kept.length - 2] < minGap) kept.pop()
    kept.push(n)
  }
  return kept
}

export function lineChart(env: CardEnv, x: number, y: number, w: number, h: number, values: number[], opts: LineChartOptions = {}) {
  const { ctx, C } = env
  if (values.length < 2) return
  const left = 62
  const right = 16
  const top = 12
  const bottom = 30
  const px = x + left
  const py = y + top
  const pw = w - left - right
  const ph = h - top - bottom

  let min = Math.min(...values)
  let max = Math.max(...values)
  const pad = (max - min || 1) * 0.1
  min -= pad
  max += pad
  const ticks = niceTicks(min, max)
  const X = (i: number) => px + (i / (values.length - 1)) * pw
  const Y = (v: number) => py + ph - ((v - min) / (max - min)) * ph

  // Cuadrícula y ticks
  ctx.lineWidth = 1
  for (const t of ticks) {
    ctx.strokeStyle = C.line
    ctx.globalAlpha = 0.55
    ctx.beginPath()
    ctx.moveTo(px, Y(t))
    ctx.lineTo(px + pw, Y(t))
    ctx.stroke()
    ctx.globalAlpha = 1
    text(env, String(Math.round(t)), px - 10, Y(t) + 5, `500 14px ${MONO}`, C.muted, 'right')
  }

  // Líneas de referencia (inicio de cada rango)
  for (const band of opts.bands ?? []) {
    if (band.value <= min || band.value >= max) continue
    ctx.save()
    ctx.setLineDash([8, 8])
    ctx.strokeStyle = band.color
    ctx.globalAlpha = 0.6
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(px, Y(band.value))
    ctx.lineTo(px + pw, Y(band.value))
    ctx.stroke()
    ctx.restore()
    text(env, band.label.toUpperCase(), px + 8, Y(band.value) - 7, `700 12px ${MONO}`, band.color)
  }

  // Área bajo la línea (con el color del último valor) y la línea, tramo a tramo
  const colorAt = opts.colorAt ?? (() => C.accent)
  const lastColor = colorAt(values[values.length - 1])
  const g = ctx.createLinearGradient(0, py, 0, py + ph)
  g.addColorStop(0, lastColor + '55')
  g.addColorStop(1, lastColor + '00')
  ctx.beginPath()
  values.forEach((v, i) => (i === 0 ? ctx.moveTo(X(i), Y(v)) : ctx.lineTo(X(i), Y(v))))
  ctx.lineTo(X(values.length - 1), py + ph)
  ctx.lineTo(X(0), py + ph)
  ctx.closePath()
  ctx.fillStyle = g
  ctx.fill()
  ctx.lineWidth = 3
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (let i = 1; i < values.length; i++) {
    ctx.beginPath()
    ctx.moveTo(X(i - 1), Y(values[i - 1]))
    ctx.lineTo(X(i), Y(values[i]))
    ctx.strokeStyle = colorAt((values[i - 1] + values[i]) / 2)
    ctx.stroke()
  }

  // Último punto y, si se pide, el máximo
  const dot = (i: number, color: string) => {
    ctx.beginPath()
    ctx.arc(X(i), Y(values[i]), 6, 0, Math.PI * 2)
    ctx.fillStyle = C.bg
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = color
    ctx.stroke()
  }
  if (opts.markPeak) {
    const peak = values.indexOf(Math.max(...values))
    const peakColor = colorAt(values[peak])
    dot(peak, peakColor)
    const near = X(peak) > px + pw - 110
    text(env, opts.markPeak, X(peak) + (near ? -12 : 12), Y(values[peak]) - 10, `700 16px ${MONO}`, peakColor, near ? 'right' : 'left')
  }
  dot(values.length - 1, lastColor)

  if (opts.numberedX) {
    // Cada rótulo necesita unos 40 px de aire; el eje mide `pw` px para values.length - 1 pasos
    const minGap = Math.max(1, Math.ceil((40 * (values.length - 1)) / pw))
    for (const t of xAxisTicks(values.length, minGap)) text(env, String(t), X(t - 1), y + h - 8, `500 14px ${MONO}`, C.muted, 'center')
  }
  if (opts.startLabel) text(env, opts.startLabel, px, y + h - 8, `500 14px ${MONO}`, C.muted, 'left')
  if (opts.endLabel) text(env, opts.endLabel, px + pw, y + h - 8, `500 14px ${MONO}`, C.muted, 'right')
}

/** Reduce una serie a `max` puntos tomando uno de cada tantos (conservando siempre el primero y el último) */
export function downsample<T>(values: T[], max: number): T[] {
  if (values.length <= max) return values
  const out: T[] = []
  for (let i = 0; i < max; i++) out.push(values[Math.round((i / (max - 1)) * (values.length - 1))])
  return out
}

/** Cabecera de la tarjeta: marca y nombre a la izquierda, contexto a la derecha. Devuelve el alto que ocupa */
export function cardHeader(env: CardEnv, name: string, title: string, rightTop: string, rightBottom: string): number {
  const { C, display } = env
  spaced(env, 'MKW HUB', CARD_PAD, 46, `600 14px ${SANS}`, C.muted, 5)
  fitted(env, name.toUpperCase(), CARD_PAD, 116, 620, 900, 64, display, C.accent, 'left', 34)
  fitted(env, title.toUpperCase(), CARD_W - CARD_PAD, 80, 460, 800, 30, display, C.ink, 'right', 18)
  if (rightTop) fitted(env, rightTop, CARD_W - CARD_PAD, 108, 460, 600, 20, SANS, C.muted, 'right', 14)
  if (rightBottom) fitted(env, rightBottom, CARD_W - CARD_PAD, 134, 460, 600, 18, SANS, C.muted, 'right', 14)
  return 150
}

export function cardFooter(env: CardEnv, y: number) {
  spaced(env, 'MKW-HUB.VERCEL.APP', CARD_W / 2, y + 22, `600 13px ${SANS}`, env.C.muted, 5, 'center')
}
