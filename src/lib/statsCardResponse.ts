/**
 * Respuesta HTTP con una tarjeta de estadísticas de un jugador como imagen PNG, para el bot de Discord. La sirve api/table.ts:
 *   /api/table?kind=lounge&l=<id del jugador en el Lounge>[&season=N][&design=official][&lang=es|en][&v=<versión>]   estadísticas del Lounge (/stats)
 *   /api/table?kind=lounge&l=<id del jugador en el Lounge>&last=N[&design=…][&lang=…][&v=…]                           las mismas estadísticas de las últimas N mesas (/last)
 *   /api/table?kind=last&l=<id del Lounge>[&count=1-15][&design=…][&lang=…][&v=…]   gráfica y tabla de los últimos eventos (/last_list)
 *   /api/table?kind=tracks&p=<id del perfil>[&type=all|war|lounge|sq][&n=4][&show=both|best|worst|8-16][&design=…][&lang=…][&v=…]   pistas (/stats mode:Tracks)
 * (en el plan Hobby de Vercel solo caben 12 funciones, así que comparte la de las tablas). Dibuja con el mismo motor y los mismos
 * diseños que las tablas. Lee de la base de datos lo mismo que ya enseña la web; `v` solo sirve para que Discord no reutilice una imagen
 * guardada de antes. Sus imports llevan .js por las funciones de Vercel.
 */
import { createClient } from '@supabase/supabase-js'
import { drawCompareCard, type CompareCardData } from './compareCard.js'
import { loungeCompareModel } from './discord/loungeCompare.js'
import { asFilter as asStatsFilter, selectTimeline, trackCompareModel } from './discord/statsView.js'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { medalSvg, type MedalKind } from './medalSvg.js'
import type { Glyph } from './achievements.js'
import type { Tier } from './badges.js'
import { ensureCachePlayer } from './loungeSync.js'
import { lastCardLabels, loungeCardLabels } from './discord/loungeView.js'
import { tracksCardLabels } from './discord/tracksView.js'
import { asFilter } from './discord/statsView.js'
import { supabaseBotStore } from './discord/store.js'
import { drawLoungeCard } from './loungeCard.js'
import { DEFAULT_LAST, MAX_LAST_LIST, drawLastCard } from './loungeLast.js'
import { fontReader } from './serverFonts.js'
import { computePlayerAnalytics } from './playerAnalytics.js'
import { renderCanvasPng } from './tableImageServer.js'
import { DEFAULT_TRACK_COUNT, parseTracksShow, drawTracksCard, MAX_TRACK_COUNT } from './tracksCard.js'
import { parseDesign, PRESET_IDS } from './warDesign.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_DESIGN = 'official'

const intParam = (url: URL, name: string): number | undefined => {
  const raw = url.searchParams.get(name)
  return raw !== null && /^\d{1,5}$/.test(raw) ? Number(raw) : undefined
}

const GLYPHS: Glyph[] = ['crown', 'podium', 'flag', 'chevrons', 'bars', 'ring', 'bolt', 'star', 'trophy']

/** /api/table?kind=medal&g=<dibujo>&t=<nivel 0-5>&m=metal|ruby|legend: la medalla de un logro como PNG (no toca la base de datos) */
async function medalResponse(url: URL): Promise<Response> {
  const glyph = GLYPHS.find((g) => g === url.searchParams.get('g'))
  const tier = Number(url.searchParams.get('t'))
  const m = url.searchParams.get('m')
  const kind: MedalKind = m === 'ruby' || m === 'legend' ? m : 'metal'
  if (!glyph || !Number.isInteger(tier) || tier < 0 || tier > 5) return new Response('Bad request', { status: 400 })
  const img = await loadImage(Buffer.from(medalSvg(glyph, tier as Tier, kind)))
  const w = 256
  const h = Math.round((w * 62) / 56)
  const canvas = createCanvas(w, h)
  canvas.getContext('2d').drawImage(img, 0, 0, w, h)
  return new Response(new Uint8Array(canvas.toBuffer('image/png')), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, s-maxage=86400, immutable' },
  })
}

/**
 * /api/table?kind=compare&m=lounge&l=<id del Lounge>&o=<id del rival>[&events=N][&design=…][&lang=…][&v=…]   comparación de Lounge
 * /api/table?kind=compare&m=tracks&p=<perfil>&o=<perfil del rival>[&type=all|war|lounge|sq][&events=N][&design=…][&lang=…][&v=…]   comparación de pistas
 */
async function compareCardResponse(url: URL): Promise<Response> {
  const supabaseUrl = process.env.VITE_SUPABASE_URL
  const secretKey = process.env.SUPABASE_SECRET_KEY
  if (!supabaseUrl || !secretKey) return new Response('Not configured', { status: 503 })
  const lang = url.searchParams.get('lang') === 'es' ? 'es' : 'en'
  const preset = PRESET_IDS.find((id) => id === url.searchParams.get('design')) ?? DEFAULT_DESIGN
  const design = parseDesign({ preset, colors: {}, photo: null })
  const events = intParam(url, 'events')
  const mode = url.searchParams.get('m')
  const other = url.searchParams.get('o') ?? ''
  try {
    const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false } })
    const store = supabaseBotStore(admin)
    let model: CompareCardData | null = null
    if (mode === 'lounge') {
      const a = Number(url.searchParams.get('l'))
      const b = Number(other)
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) return new Response('Bad request', { status: 400 })
      await Promise.all([ensureCachePlayer(admin, a), ensureCachePlayer(admin, b)])
      const [sa, sb] = await Promise.all([store.lounge(a), store.lounge(b)])
      const rel = url.searchParams.get('rel')
      const relation = rel === 'team' || rel === 'opponents' ? rel : 'both'
      model = sa && sb ? loungeCompareModel({ name: sa.name, summary: sa, id: a }, { name: sb.name, summary: sb, id: b }, lang, events, relation) : null
    } else if (mode === 'tracks') {
      const p = url.searchParams.get('p') ?? ''
      if (!UUID.test(p) || !UUID.test(other)) return new Response('Bad request', { status: 400 })
      const filter = asStatsFilter(url.searchParams.get('type'))
      const [ta, tb, na, nb] = await Promise.all([store.timeline(p), store.timeline(other), store.profileName(p), store.profileName(other)])
      const ra = selectTimeline(ta, filter, events)
      const rb = selectTimeline(tb, filter, events)
      model = ra.length && rb.length ? trackCompareModel({ name: na, rows: ra }, { name: nb, rows: rb }, lang, filter, events) : null
    } else return new Response('Bad request', { status: 400 })
    if (!model) return new Response('No data', { status: 404 })
    const data = model
    const png = await renderCanvasPng(fontReader(url.origin), () => drawCompareCard(data, design))
    if (!png) return new Response('No data', { status: 404 })
    return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400' } })
  } catch (err) {
    console.error('compare card', err)
    return new Response('Error', { status: 500 })
  }
}

export async function statsCardResponse(url: URL): Promise<Response> {
  const kind = url.searchParams.get('kind')
  if (kind === 'medal') {
    try {
      return await medalResponse(url)
    } catch (err) {
      console.error('medal', err)
      return new Response('Error', { status: 500 })
    }
  }
  const profileId = url.searchParams.get('p') ?? ''
  const loungeId = Number(url.searchParams.get('l'))
  if (kind === 'compare') return await compareCardResponse(url)
  if (kind !== 'lounge' && kind !== 'last' && kind !== 'tracks') return new Response('Bad request', { status: 400 })
  // Lounge y últimas mesas van por el id del jugador del Lounge (no hace falta tener cuenta en la web); pistas, por el perfil de la web
  if (kind === 'tracks' ? !UUID.test(profileId) : !Number.isInteger(loungeId) || loungeId < 1) return new Response('Bad request', { status: 400 })

  const supabaseUrl = process.env.VITE_SUPABASE_URL
  const secretKey = process.env.SUPABASE_SECRET_KEY
  if (!supabaseUrl || !secretKey) return new Response('Not configured', { status: 503 })

  const lang = url.searchParams.get('lang') === 'es' ? 'es' : 'en'
  const requested = url.searchParams.get('design')
  const preset = PRESET_IDS.find((id) => id === requested) ?? DEFAULT_DESIGN
  const design = parseDesign({ preset, colors: {}, photo: null })

  try {
    const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false } })
    // Primera vez de un jugador: se descarga aquí (solo esta vez); después lo mantiene al día el trabajo automático
    if (kind !== 'tracks') await ensureCachePlayer(admin, loungeId)
    const store = supabaseBotStore(admin)
    const read = fontReader(url.origin)
    let png: Buffer | null
    if (kind === 'last') {
      const count = Math.min(MAX_LAST_LIST, Math.max(1, intParam(url, 'count') ?? DEFAULT_LAST))
      const summary = await store.lastLoungeEvents(loungeId, count)
      png = summary.events.length === 0 ? null : await renderCanvasPng(read, () => drawLastCard(summary, lastCardLabels(lang, summary), design))
    } else if (kind === 'tracks') {
      const filter = asFilter(url.searchParams.get('type'))
      const analytics = computePlayerAnalytics(await store.timeline(profileId), filter)
      if (analytics) {
        const name = await store.profileName(profileId)
        const count = Math.min(MAX_TRACK_COUNT, Math.max(1, intParam(url, 'n') ?? DEFAULT_TRACK_COUNT))
        const show = parseTracksShow(url.searchParams.get('show')) ?? { mode: 'both' as const }
        png = await renderCanvasPng(read, () => drawTracksCard(analytics, tracksCardLabels(lang, filter), design, { name, count, show }))
      } else png = null
    } else {
      const season = intParam(url, 'season')
      const summary = await store.lounge(loungeId)
      if (!summary) return new Response('Not found', { status: 404 })
      const last = intParam(url, 'last')
      const scope = season === 0 ? null : (season ?? summary.season)
      png = await renderCanvasPng(read, () => drawLoungeCard(summary, season, loungeCardLabels(lang, scope, last), design, last))
    }
    if (!png) return new Response('No data', { status: 404 })
    return new Response(new Uint8Array(png), {
      headers: {
        'Content-Type': 'image/png',
        // Cada mensaje del bot lleva su propia versión (`v`), así que la misma URL siempre es la misma imagen
        'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
      },
    })
  } catch (err) {
    console.error('stats card', err)
    return new Response('Error', { status: 500 })
  }
}
