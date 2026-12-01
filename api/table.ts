/**
 * Imagen PNG de una tabla de war con el diseño de la web (la misma de /tablas), para el bot de Discord:
 *   /api/table?d=<tabla codificada>[&design=official][&lang=es|en|fr][&lh=<logo del equipo 1>][&la=<logo del equipo 2>]
 * `d` es el mismo código de los enlaces /t. Los logos solo se aceptan si son de mkcentral.com (como en api/logo).
 * Solo dibuja lo que viene en la URL: no lee ni escribe nada en la base de datos.
 *
 * Los imports llevan .js porque Vercel compila cada archivo por separado como ESM.
 */
import { en } from '../src/i18n/en.js'
import { fr } from '../src/i18n/fr.js'
import { es } from '../src/i18n/es.js'
import { buildTable, decodeWar } from '../src/lib/freeTable.js'
import { ordinal, type OrdinalLang } from '../src/lib/ordinal.js'
import { renderTablePng } from '../src/lib/tableImageServer.js'
import { parseDesign, PRESET_IDS } from '../src/lib/warDesign.js'

/** El diseño por defecto de las tablas del bot: el de las competiciones oficiales */
const DEFAULT_DESIGN = 'official'

/** Idiomas de la imagen: sin japonés porque las fuentes no llevan kanji (cae al inglés) */
type Lang = 'es' | 'en' | 'fr'
const DICTS = { es, en, fr }
const langOf = (value: string | null): Lang => (value === 'es' ? 'es' : value === 'fr' ? 'fr' : 'en')

const PRODUCTION = 'https://mkw-hub.vercel.app'

/** Las tipografías están en public/fonts: se piden a la propia web (o a producción si esta no responde, p. ej. previsualizaciones protegidas) */
function fontReader(origin: string) {
  const get = async (base: string, file: string) => {
    const res = await fetch(`${base}/fonts/${file}`)
    if (!res.ok) throw new Error(`font ${file}: ${res.status}`)
    return res.arrayBuffer()
  }
  return (file: string) => get(origin, file).catch(() => get(PRODUCTION, file))
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const shared = decodeWar(url.searchParams.get('d'))
  if (!shared) return new Response('Bad request', { status: 400 })

  const lang = langOf(url.searchParams.get('lang'))
  const dict = DICTS[lang]
  const requested = url.searchParams.get('design')
  const preset = PRESET_IDS.find((id) => id === requested) ?? DEFAULT_DESIGN
  // Los colores propios del enlace (si los lleva) se respetan; la foto de fondo no viaja en los enlaces
  const design = parseDesign({ preset, colors: shared.design?.preset === preset ? shared.design.colors : {}, photo: null })

  try {
    const png = await renderTablePng({
      data: buildTable(shared.war),
      design,
      labels: { player: dict['event.player'], points: dict['event.points'], war: 'WAR', place: (n) => ordinal(n, lang as OrdinalLang) },
      logoUrls: { home: url.searchParams.get('lh'), away: url.searchParams.get('la') },
      readFont: fontReader(url.origin),
    })
    return new Response(new Uint8Array(png), {
      headers: {
        'Content-Type': 'image/png',
        // La misma URL da siempre la misma imagen: un día en el navegador y la CDN, y una semana sirviendo la anterior mientras se renueva
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
      },
    })
  } catch (err) {
    console.error('table', err)
    return new Response('Error', { status: 500 })
  }
}
