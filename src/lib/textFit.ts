/**
 * Recorta un texto para que quepa en `maxWidth` añadiendo "…".
 * `measure` devuelve el ancho de un texto (en el canvas, ctx.measureText(s).width).
 * Sin imports a propósito: lo usan también las funciones de Vercel (api/table.ts).
 */
export function fitText(text: string, maxWidth: number, measure: (s: string) => number): string {
  if (measure(text) <= maxWidth) return text
  const chars = [...text]
  let lo = 0
  let hi = chars.length
  // Búsqueda binaria del prefijo más largo que cabe con la elipsis
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (measure(chars.slice(0, mid).join('') + '…') <= maxWidth) lo = mid
    else hi = mid - 1
  }
  return chars.slice(0, lo).join('').trimEnd() + '…'
}
