/**
 * Cómo leen las funciones de Vercel las tipografías de public/fonts: se piden a la propia web (o a producción si esta no responde,
 * p. ej. previsualizaciones protegidas). Las usan api/table.ts y api/stats-card.ts. Sin imports a propósito.
 */
const PRODUCTION = 'https://mkw-hub.vercel.app'

export function fontReader(origin: string): (file: string) => Promise<ArrayBuffer> {
  const get = async (base: string, file: string) => {
    const res = await fetch(`${base}/fonts/${file}`)
    if (!res.ok) throw new Error(`font ${file}: ${res.status}`)
    return res.arrayBuffer()
  }
  return (file) => get(origin, file).catch(() => get(PRODUCTION, file))
}
