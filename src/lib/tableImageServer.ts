/*
 * Imagen de la tabla de war libre dibujada en el servidor (api/table.ts), con el mismo dibujo que la web (tableImageCore.ts) sobre
 * @napi-rs/canvas. La usa el bot de Discord: Discord enseña la imagen de una URL, así que el PNG sale de este endpoint.
 * Solo se ejecuta en las funciones de Vercel (importa un módulo nativo): la web no lo carga. Los imports llevan .js.
 */
import { createCanvas, GlobalFonts, loadImage, type Canvas } from '@napi-rs/canvas'
import { setCanvasFactory } from './canvasFactory.js'
import type { TableData } from './freeTable.js'
import { isAllowedLogoUrl, MAX_LOGO_BYTES, sniffImageMime } from './logoProxy.js'
import { drawTable, type LogoImage, type TableLabels, type TableLogos } from './tableImageCore.js'
import type { WarDesign } from './warDesign.js'

/** Las mismas tipografías que carga la web (public/fonts) y, para el griego (ηβ…), Noto Sans */
export const TABLE_FONTS: { file: string; family: string }[] = [
  ...[400, 500, 600, 700].map((w) => ({ file: `barlow-latin-${w}-normal.woff`, family: 'Barlow' })),
  ...[700, 800, 900].map((w) => ({ file: `big-shoulders-display-latin-${w}-normal.woff`, family: 'Big Shoulders Display' })),
  ...[500, 700, 900].map((w) => ({ file: `bodoni-moda-latin-${w}-normal.woff`, family: 'Bodoni Moda' })),
  ...[500, 700].map((w) => ({ file: `jetbrains-mono-latin-${w}-normal.woff`, family: 'JetBrains Mono' })),
  ...[600, 700].map((w) => ({ file: `noto-sans-greek-${w}-normal.woff`, family: 'Noto Sans' })),
]

/** Lee un archivo de public/fonts (en Vercel se pide a la propia web; en las pruebas, del disco) */
export type FontReader = (file: string) => Promise<ArrayBuffer>

let fontsReady: Promise<void> | null = null

/** Registra las tipografías una sola vez por proceso; si falla, se vuelve a intentar en la siguiente imagen */
export function ensureFonts(read: FontReader): Promise<void> {
  fontsReady ??= Promise.all(
    TABLE_FONTS.map(async ({ file, family }) => {
      GlobalFonts.register(Buffer.from(await read(file)), family)
    }),
  )
    .then(() => undefined)
    .catch((err) => {
      fontsReady = null
      throw err
    })
  return fontsReady
}

/** Logo de MKC descargado directamente (el servidor no necesita CORS); null si no es un logo permitido o no se puede cargar a tiempo */
export async function fetchLogo(url: string | null | undefined, timeoutMs = 2500): Promise<LogoImage | null> {
  if (!isAllowedLogoUrl(url)) return null
  try {
    // redirect: 'error' para que un redireccionamiento no saque la petición de mkcentral.com
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES || !sniffImageMime(bytes)) return null
    return (await loadImage(Buffer.from(bytes))) as unknown as LogoImage
  } catch {
    return null
  }
}

/** Hosts que no se descargan nunca: la propia máquina o redes internas */
const PRIVATE_HOST = /^(localhost|.*\.(local|internal|localhost))$|^\[|^\d{1,3}(\.\d{1,3}){3}$/i
const MAX_PHOTO_BYTES = 6_000_000

/** Foto de fondo descargada de una URL https pública (la de un adjunto de Discord, por ejemplo); null si no es una imagen válida o no llega a tiempo */
export async function fetchPhoto(url: string | null | undefined, timeoutMs = 4000): Promise<LogoImage | null> {
  if (!url || url.length > 800) return null
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.username || u.password || PRIVATE_HOST.test(u.hostname)) return null
    const res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES || !sniffImageMime(bytes)) return null
    return (await loadImage(Buffer.from(bytes))) as unknown as LogoImage
  } catch {
    return null
  }
}

export type TableImageRequest = {
  data: TableData
  design: WarDesign
  labels: TableLabels
  /** URLs de los logos de MKC de cada equipo (los que no sean de MKC se ignoran) */
  logoUrls: { home?: string | null; away?: string | null }
  /** Foto de fondo opcional (URL https) */
  photoUrl?: string | null
  readFont: FontReader
}

/** PNG de cualquier imagen dibujada con canvasFactory (tablas, tarjetas de estadísticas): registra las tipografías y usa el canvas del servidor */
export async function renderCanvasPng(readFont: FontReader, draw: () => HTMLCanvasElement | null | Promise<HTMLCanvasElement | null>): Promise<Buffer | null> {
  await ensureFonts(readFont)
  setCanvasFactory((w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement)
  const canvas = (await draw()) as unknown as Canvas | null
  return canvas ? canvas.toBuffer('image/png') : null
}

/** PNG de la tabla */
export async function renderTablePng(req: TableImageRequest): Promise<Buffer> {
  const [home, away, photo] = await Promise.all([fetchLogo(req.logoUrls.home), fetchLogo(req.logoUrls.away), fetchPhoto(req.photoUrl)])
  const logos: TableLogos = { home, away }
  const png = await renderCanvasPng(req.readFont, () => drawTable(req.data, req.design, photo as unknown as HTMLImageElement | null, req.labels, logos))
  if (!png) throw new Error('empty table image')
  return png
}
