/**
 * Tarjeta de estadísticas de un jugador como imagen PNG, para el bot de Discord (/stats):
 *   /api/stats-card?kind=lounge&p=<id del perfil>[&season=N][&design=official][&lang=es|en][&v=<versión>]
 * Dibuja con el mismo motor y los mismos diseños que las tablas (api/table.ts). Lee de la base de datos lo mismo que ya enseña la web
 * (la cuenta del Lounge de un perfil), y `v` solo sirve para que Discord no reutilice una imagen guardada de antes.
 *
 * Los imports llevan .js porque Vercel compila cada archivo por separado como ESM.
 */
import { createClient } from '@supabase/supabase-js'
import { drawLoungeCard } from '../src/lib/loungeCard.js'
import { loungeCardLabels } from '../src/lib/discord/loungeView.js'
import { supabaseBotStore } from '../src/lib/discord/store.js'
import { fontReader } from '../src/lib/serverFonts.js'
import { renderCanvasPng } from '../src/lib/tableImageServer.js'
import { parseDesign, PRESET_IDS } from '../src/lib/warDesign.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_DESIGN = 'official'

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const kind = url.searchParams.get('kind')
  const profileId = url.searchParams.get('p') ?? ''
  if (kind !== 'lounge' || !UUID.test(profileId)) return new Response('Bad request', { status: 400 })

  const supabaseUrl = process.env.VITE_SUPABASE_URL
  const secretKey = process.env.SUPABASE_SECRET_KEY
  if (!supabaseUrl || !secretKey) return new Response('Not configured', { status: 503 })

  const lang = url.searchParams.get('lang') === 'es' ? 'es' : 'en'
  const requested = url.searchParams.get('design')
  const preset = PRESET_IDS.find((id) => id === requested) ?? DEFAULT_DESIGN
  const seasonParam = url.searchParams.get('season')
  const season = seasonParam !== null && /^\d{1,2}$/.test(seasonParam) ? Number(seasonParam) : undefined

  try {
    const db = createClient(supabaseUrl, secretKey, { auth: { persistSession: false } })
    const summary = await supabaseBotStore(db).lounge(profileId)
    if (!summary) return new Response('Not found', { status: 404 })

    const scope = season === 0 ? null : (season ?? summary.season)
    const png = await renderCanvasPng(fontReader(url.origin), () =>
      drawLoungeCard(summary, season, loungeCardLabels(lang, scope), parseDesign({ preset, colors: {}, photo: null })),
    )
    if (!png) return new Response('No data', { status: 404 })
    return new Response(new Uint8Array(png), {
      headers: {
        'Content-Type': 'image/png',
        // Cada mensaje del bot lleva su propia versión (`v`), así que la misma URL siempre es la misma imagen
        'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
      },
    })
  } catch (err) {
    console.error('stats-card', err)
    return new Response('Error', { status: 500 })
  }
}
