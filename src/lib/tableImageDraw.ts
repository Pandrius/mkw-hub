/*
 * Imagen de la tabla de war libre en el navegador: espera a las fuentes, carga la foto de fondo y exporta a PNG.
 * El dibujo en sí está en tableImageCore.ts, que también usa el bot de Discord en el servidor (api/table.ts).
 */
import type { TableData } from './freeTable'
import { PRESET_STYLE, type WarDesign } from './warDesign'
import { drawTable, MIN_TABLE_DIM, type TableLabels, type TableLogos } from './tableImageCore'
import { canvasToPng, loadPhoto, waitForFonts } from './warImageDraw'

export { MIN_TABLE_DIM }
export type { TableLabels }

/** Dibuja la tabla y la exporta a PNG: espera a las fuentes y carga la foto de fondo si hay */
export async function renderTableImage(data: TableData, design: WarDesign, labels: TableLabels, logos: TableLogos | null = null): Promise<Blob> {
  const sample = [data.title, data.home.tag, data.home.name, data.away.tag, data.away.name, ...data.home.players.map((p) => p.name), ...data.away.players.map((p) => p.name), labels.player, labels.points, labels.war, ...Array.from({ length: 24 }, (_, i) => labels.place?.(i + 1) ?? ''), '0123456789±+-–·…—'].join('')
  const [photo] = await Promise.all([loadPhoto(design.photo?.dataUrl), waitForFonts(sample, PRESET_STYLE[design.preset] === 'elegant')])
  return canvasToPng(drawTable(data, design, photo, labels, logos))
}

/** Nombre de archivo seguro: tabla-NB-vs-RKL.png */
export function tableFileName(data: TableData): string {
  const clean = (s: string) => s.normalize('NFKD').replace(/[^\w-]+/g, '').slice(0, 20) || 'team'
  return `tabla-${clean(data.home.tag)}-vs-${clean(data.away.tag)}.png`
}
