import { describe, expect, it } from 'vitest'
import type { TimedResult } from '../form'
import { handleInteraction, type BotStore } from './bot'
import { COMMANDS } from './commands'
import { helpEmbed } from './help'
import { asFilter, compareEmbed, selectTimeline, sharedTracks, statsEmbed, statsOf, trackEmbed, trackCompareModel } from './statsView'
import { EPHEMERAL, InteractionType, type CommandOption, type Interaction } from './types'

const race = (eventId: string, date: string, trackId: string, position: number, kind: TimedResult['kind'] = 'war', raceNo = 1): TimedResult => ({
  eventId,
  kind,
  trackId,
  position,
  raceNo,
  date,
  racers: 12,
  verified: true,
})

// A: dos wars viejas y un lounge reciente. B: una sola war.
const A: TimedResult[] = [
  ...[1, 2, 3].map((n) => race('w1', '2026-10-01T20:00:00Z', 'rainbow-road', n, 'war', n)),
  ...[3, 3, 4].map((n, i) => race('w2', '2026-10-05T20:00:00Z', 'rainbow-road', n, 'war', i + 1)),
  race('l1', '2026-11-01T20:00:00Z', 'dk-pass', 1, 'lounge'),
]
const B: TimedResult[] = [
  ...[5, 6, 7].map((n, i) => race('w9', '2026-10-02T20:00:00Z', 'rainbow-road', n, 'war', i + 1)),
  race('w9', '2026-10-02T20:00:00Z', 'dk-pass', 9, 'war', 4),
]

describe('selectTimeline', () => {
  it('filtra por tipo y se queda con los últimos N eventos por fecha', () => {
    expect(selectTimeline(A, 'all').length).toBe(7)
    expect(selectTimeline(A, 'war').length).toBe(6)
    expect(new Set(selectTimeline(A, 'all', 2).map((r) => r.eventId))).toEqual(new Set(['l1', 'w2']))
    expect(new Set(selectTimeline(A, 'war', 1).map((r) => r.eventId))).toEqual(new Set(['w2']))
  })

  it('asFilter solo acepta los filtros conocidos', () => {
    expect(asFilter('war')).toBe('war')
    expect(asFilter('nope')).toBe('all')
    expect(asFilter(undefined)).toBe('all')
  })
})

describe('embeds de estadísticas', () => {
  it('statsEmbed resume carreras, eventos y media', () => {
    const e = statsEmbed('Ana', A, 'en', 'https://x.test', 'all')
    expect(e.title).toBe('Ana · stats')
    expect(e.description).toContain('7 races in 3 events')
    expect(e.description).toContain('All events')
  })

  it('trackEmbed saca las últimas carreras y las posiciones más habituales', () => {
    const e = trackEmbed('Ana', 'rainbow-road', selectTimeline(A, 'war'), 'en', 'https://x.test', 'war')
    expect(e.title).toContain('RR')
    expect(e.description).toContain('6 races')
    expect(e.fields?.[0].value).toBe('4º · 3º · 3º · 3º · 2º · 1º')
    expect(e.fields?.[1].value).toContain('3º ×3')
  })

  it('el modelo de /compare enfrenta a los dos y cuenta las pistas en las que gana cada uno', () => {
    expect(sharedTracks(statsOf(A), statsOf(B)).map((s) => s.trackId)).toEqual(['rainbow-road'])
    const m = trackCompareModel({ name: 'Ana', rows: A }, { name: 'Bob', rows: B }, 'en', 'all')
    expect(m.nameA).toBe('Ana')
    expect(m.note).toContain('for Ana: 1')
    expect(m.rows.map((r) => r.label)).toEqual(['Races', 'Avg pos.', 'Pts/race'])
    // El mensaje lleva la imagen de la tarjeta con los dos perfiles
    const e = compareEmbed(m, { aId: 'p-a', bId: 'p-b', filter: 'all', events: 5, lang: 'en', siteUrl: 'https://x.test', version: '1' })
    expect(e.title).toBe('Ana vs Bob')
    const image = new URL(e.image!.url)
    expect(image.searchParams.get('kind')).toBe('compare')
    expect(image.searchParams.get('m')).toBe('tracks')
    expect(image.searchParams.get('p')).toBe('p-a')
    expect(image.searchParams.get('o')).toBe('p-b')
    expect(image.searchParams.get('events')).toBe('5')
  })

  it('la diferencia por pista sale siempre con +, sea de quien sea la lista', () => {
    for (const m of [trackCompareModel({ name: 'Ana', rows: A }, { name: 'Bob', rows: B }, 'en', 'all'), trackCompareModel({ name: 'Bob', rows: B }, { name: 'Ana', rows: A }, 'en', 'all')]) {
      const rows = m.lists.flatMap((l) => l.rows)
      expect(rows.length).toBeGreaterThan(0)
      for (const r of rows) expect(r.gain).toMatch(/^\+\d+\.\d{2}$/)
    }
  })
})

type Def = { name: string; description: string; description_localizations?: Record<string, string>; type: number; required?: boolean; options?: Def[] }
const walk = (o: Def): Def[] => [o, ...(o.options ?? []).flatMap(walk)]

describe('definición de comandos', () => {
  it('todos van en inglés, en minúsculas y con descripciones de hasta 100 caracteres en inglés y español', () => {
    for (const o of (COMMANDS as unknown as Def[]).flatMap(walk)) {
      expect(o.name, o.name).toMatch(/^[a-z0-9_]{1,32}$/)
      expect(o.description.length, o.name).toBeGreaterThan(0)
      expect(o.description.length, o.name).toBeLessThanOrEqual(100)
      expect(o.description_localizations?.['es-ES']?.length ?? 0, o.name).toBeGreaterThan(0)
      expect(o.description_localizations!['es-ES'].length, o.name).toBeLessThanOrEqual(100)
    }
  })

  it('el catálogo incluye lo esperado y las opciones obligatorias van antes que las opcionales', () => {
    expect(COMMANDS.map((c) => c.name)).toEqual(['help', 'register', 'event', 'race', 'fix', 'sub', 'stats', 'last', 'last_list', 'table', 'delete', 'time', 'display_time', 'display_all_times', 'delete_time', 'show_ach', 'track', 'compare'])
    for (const c of COMMANDS as unknown as Def[]) {
      const flags = (c.options ?? []).filter((o) => o.type !== 1).map((o) => Boolean(o.required))
      expect(flags, c.name).toEqual([...flags].sort((a, b) => Number(b) - Number(a)))
    }
  })

  it('/help lista todos los comandos en los dos idiomas y cabe en los límites de Discord', () => {
    for (const lang of ['en', 'es'] as const) {
      const e = helpEmbed(lang, 'https://x.test')
      const text = (e.fields ?? []).map((f) => f.value).join('\n')
      for (const must of ['/help', '/event start', '/event show', '/event finish', '/race', '/fix', '/sub', '/stats', '/last', '/track', '/compare', '/table', '/register', '/delete race', '/delete event']) {
        expect(text, `${lang} ${must}`).toContain(must)
      }
      for (const f of e.fields ?? []) expect(f.value.length).toBeLessThan(1000)
    }
  })
})

describe('comandos de estadísticas', () => {
  const store = () =>
    ({
      profileForDiscord: async (id: string) => ({ '111': 'p-a', '222': 'p-b' })[id] ?? null,
      timeline: async (id: string) => (id === 'p-a' ? A : id === 'p-b' ? B : []),
      profileName: async (id: string) => ({ 'p-a': 'Ana', 'p-b': 'Bob' })[id] ?? id,
    }) as unknown as BotStore
  const SITE = { siteUrl: 'https://x.test' }
  const call = (name: string, options: CommandOption[] = [], user = '111'): Interaction => ({
    type: InteractionType.ApplicationCommand,
    channel_id: '9',
    locale: 'en-US',
    member: { user: { id: user } },
    data: { name, options, resolved: { users: { '222': { id: '222', username: 'bobby' }, '333': { id: '333', username: 'ghost' } } } },
  })
  const opt = (name: string, value: string | number | boolean, type = 3): CommandOption => ({ name, type, value })

  it('las respuestas las ve todo el canal (sin flag efímero); solo los errores son privados', async () => {
    for (const [name, options] of [['help', []], ['stats', [opt('mode', 'tracks')]], ['track', [opt('track', 'rr')]], ['compare', [opt('player', '222', 6)]]] as const) {
      const res = await handleInteraction(call(name, [...options]), store(), SITE)
      expect((res as { data: { flags?: number } }).data.flags, name).toBeUndefined()
      expect(res).toMatchObject({ data: { embeds: [expect.anything()] } })
    }
  })

  it('/help responde con el título', async () => {
    expect(await handleInteraction(call('help'), store(), SITE)).toMatchObject({ data: { embeds: [{ title: 'MKW Hub commands' }] } })
  })

  it('/stats de pistas: tarjeta con el filtro, cuántas y cuáles', async () => {
    const res = await handleInteraction(call('stats', [opt('mode', 'tracks'), opt('type', 'war'), opt('count', 6, 4), opt('show', '8-16'), opt('design', 'neon')]), store(), SITE)
    expect(res).toMatchObject({ data: { embeds: [{ title: 'Ana · tracks', description: expect.stringContaining('6 races in 2 events') }] } })
    const image = new URL((res as { data: { embeds: { image: { url: string } }[] } }).data.embeds[0].image.url)
    expect(image.origin + image.pathname).toBe('https://x.test/api/table')
    expect(Object.fromEntries(image.searchParams)).toMatchObject({ kind: 'tracks', p: 'p-a', type: 'war', n: '6', show: '8-16', design: 'neon', lang: 'en' })
    // Por defecto, 4 mejores y 4 peores
    const dflt = await handleInteraction(call('stats', [opt('mode', 'tracks')]), store(), SITE)
    const params = new URL((dflt as { data: { embeds: { image: { url: string } }[] } }).data.embeds[0].image.url).searchParams
    expect([params.get('n'), params.get('show'), params.get('design')]).toEqual(['4', 'both', 'official'])
  })

  it('/stats de pistas: show con un rango mal escrito o de más de 10 pistas da un error claro', async () => {
    for (const bad of ['1-11', '9-3', 'top']) {
      const res = await handleInteraction(call('stats', [opt('mode', 'tracks'), opt('show', bad)]), store(), SITE)
      expect(res, bad).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('best, worst or a range like 8-16') } })
    }
  })

  it('el buscador de show ofrece best, worst, both y devuelve un rango bien escrito', async () => {
    const ask = (value: string) =>
      handleInteraction({ type: InteractionType.Autocomplete, data: { name: 'stats', options: [{ name: 'show', type: 3, value, focused: true }] } }, store(), SITE)
    const values = async (v: string) => ((await ask(v)) as { data: { choices: { value: string }[] } }).data.choices.map((c) => c.value)
    expect(await values('')).toEqual(['both', 'best', 'worst'])
    expect(await values('w')).toEqual(['worst'])
    expect(await values('8-16')).toEqual(['8-16'])
  })

  it('/stats de otra persona y /track', async () => {
    const other = await handleInteraction(call('stats', [opt('mode', 'tracks'), opt('player', '222', 6)]), store(), SITE)
    expect(other).toMatchObject({ data: { embeds: [{ title: 'Bob · tracks' }] } })
    const track = await handleInteraction(call('track', [opt('track', 'rr')]), store(), SITE)
    expect(track).toMatchObject({ data: { embeds: [{ title: expect.stringContaining('RR') }] } })
  })

  it('/compare con otra persona; consigo mismo o sin vincular da un error claro', async () => {
    const ok = await handleInteraction(call('compare', [opt('player', '222', 6)]), store(), SITE)
    expect(ok).toMatchObject({ data: { embeds: [{ title: 'Ana vs Bob' }] } })
    const self = await handleInteraction(call('compare', [opt('player', '111', 6)]), store(), SITE)
    expect(self).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('someone else') } })
    const ghost = await handleInteraction(call('compare', [opt('player', '333', 6)]), store(), SITE)
    expect(ghost).toMatchObject({ data: { content: expect.stringContaining('ghost') } })
  })

  it('sin datos o sin cuenta vinculada: mensajes efímeros', async () => {
    const none = await handleInteraction(call('stats', [opt('mode', 'tracks'), opt('type', 'sq')]), store(), SITE)
    expect(none).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('no races') } })
    const noTrack = await handleInteraction(call('track', [opt('track', 'CC')]), store(), SITE)
    expect(noTrack).toMatchObject({ data: { content: expect.stringContaining('no races on CC') } })
    const unlinked = await handleInteraction(call('stats', [opt('mode', 'tracks')], '999'), store(), SITE)
    expect(unlinked).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining("can't find your MKW Hub account") } })
  })
})
