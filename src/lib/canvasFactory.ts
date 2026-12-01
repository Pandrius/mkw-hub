/*
 * Cómo se crea un canvas. En el navegador es un <canvas> del documento; en el servidor (api/table.ts) se cambia por el de
 * @napi-rs/canvas con `setCanvasFactory`, así el mismo dibujo de la tabla sirve para la web y para el bot de Discord.
 * Sin imports a propósito: lo cargan módulos que también se ejecutan en las funciones de Vercel.
 */
export type CanvasFactory = (width: number, height: number) => HTMLCanvasElement

const browserCanvas: CanvasFactory = (width, height) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

let factory: CanvasFactory = browserCanvas

/** Sustituye la forma de crear canvas (solo el servidor lo usa) */
export function setCanvasFactory(next: CanvasFactory | null): void {
  factory = next ?? browserCanvas
}

export const makeCanvas: CanvasFactory = (width, height) => factory(width, height)
