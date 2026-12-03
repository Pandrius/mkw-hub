import { describe, expect, it } from 'vitest'
import type { EventDetail, EventPlayer, EventRace } from '../events'
import type { TimedResult } from '../form'
import type { LoungeChange } from '../lounge'
import { loungeCompareModel } from './loungeCompare'
import { handleInteraction, type ActiveEvent, type BotOptions, type BotStore, type CreateEventArgs, type TeamRef } from './bot'
import type { LastSummary } from '../loungeLast'
import type { LoungeSummary } from './loungeView'
import { EPHEMERAL, InteractionType, ResponseType, type CommandOption, type Interaction } from './types'

/** BotStore en memoria: lo justo para recorrer una war completa sin base de datos */
const TEAMS: TeamRef[] = [
  { id: 10, name: 'MKW Hub', tag: 'MKH', logoUrl: 'https://www.mkcentral.com/logo/10.png' },
  { id: 20, name: 'Alphabet', tag: 'ABC', logoUrl: null },
]

type StoredTime = { profileId: string | null; discordId: string; trackId: string; category: 'race' | 'flap'; nita: boolean; timeMs: number; playerName: string }
/** Perfiles con permisos para borrar los tiempos de otros */
const STAFF = ['profile-1']
/** Miembros (perfiles) de los equipos de prueba */
const TEAM_MEMBERS: Record<number, string[]> = { 10: ['profile-1', 'profile-2'] }

function memoryStore(
  linked: Record<string, string> = { '111': 'profile-1' },
  timelines: Record<string, TimedResult[]> = {},
  names: Record<string, string> = {},
  lounges: Record<string, LoungeSummary> = {},
  lasts: Record<string, LastSummary> = {},
) {
  const active = new Map<string, ActiveEvent>()
  const events = new Map<string, EventDetail>()
  let nextPlayer = 1
  let nextRace = 1
  let times: StoredTime[] = []

  const store: BotStore = {
    profileForDiscord: async (id) => linked[id] ?? null,
    getActive: async (channel) => active.get(channel) ?? null,
    setActive: async (channel, a) => void active.set(channel, a),
    setLineup: async (channel, lineup) => void active.set(channel, { ...active.get(channel)!, lineup }),
    getEvent: async (id) => structuredClone(events.get(id) ?? null),
    teamsOf: async () => [TEAMS[0]],
    teamsByTag: async (tag) => (tag.toLowerCase() === 'abc' ? [{ id: 20, name: 'Alphabet', tag: 'ABC' }] : []),
    searchTeams: async (q) => TEAMS.filter((t) => `${t.name} ${t.tag}`.toLowerCase().includes(q.toLowerCase())),
    teamById: async (id) => TEAMS.find((t) => t.id === id) ?? null,
    // 111 (con perfil) y 333 (sin perfil en MKW Hub) tienen cuenta en el Lounge; 999 no
    loungePlayer: async (id) => ({ '111': { loungeId: 7, name: 'Peckmat' }, '333': { loungeId: 9, name: 'Sin Web' } })[id] ?? null,
    lounge: async (loungeId) => lounges[String(loungeId)] ?? null,
    lastLoungeEvents: async (loungeId, count) => {
      const s = lasts[String(loungeId)] ?? { name: String(loungeId), mmr: null, total: 0, events: [] }
      return { ...s, events: s.events.slice(0, count) }
    },
    async deleteRace(actor, id, raceNo) {
      const ev = events.get(id)!
      if (ev.event.created_by !== actor || ev.event.status !== 'open') throw new Error('forbidden: event is closed or not yours')
      ev.races = ev.races.filter((r) => r.race_no !== raceNo)
    },
    async deleteEvent(actor, id) {
      const ev = events.get(id)!
      if (ev.event.created_by !== actor || ev.event.status !== 'open') throw new Error('forbidden: only the creator (while open) or an admin can delete it')
      events.delete(id)
      for (const [channel, a] of active) if (a.eventId === id) active.delete(channel)
    },
    canEdit: async (actor, id) => events.get(id)?.event.created_by === actor && events.get(id)?.event.status === 'open',
    async createEvent(actor, a: CreateEventArgs) {
      const id = `ev-${events.size + 1}`
      const players: EventPlayer[] = a.players.map((entry) => ({
        id: nextPlayer++,
        event_id: id,
        name: entry.includes('=') ? entry.split('=')[1].trim() : entry,
        profile_id: null,
      }))
      events.set(id, {
        event: {
          id,
          kind: a.kind,
          status: 'open',
          team_tag: a.teamTag,
          team_name: a.teamName,
          team_id: a.teamId,
          opponent_tag: a.opponentTag,
          opponent_name: a.opponentName,
          opponent_team_id: a.opponentTeamId,
          penalties: [],
          substitutions: [],
          opponent_players: a.opponentPlayers.length > 0 ? a.opponentPlayers : null,
          created_by: actor,
          created_at: '2026-10-05T20:00:00Z',
          finished_at: null,
        },
        players,
        races: [],
      })
      return id
    },
    async addPlayer(_actor, id, entry) {
      const p = { id: nextPlayer++, event_id: id, name: entry, profile_id: null }
      events.get(id)!.players.push(p)
      return p.id
    },
    async saveRace(_actor, id, raceNo, trackId, results, missingHome, missingAway, isSection, opponentResults) {
      const ev = events.get(id)!
      const race: EventRace = { id: nextRace++, race_no: raceNo, track_id: trackId, missing_home: missingHome, missing_away: missingAway, race_results: results, is_section: isSection, opponent_results: opponentResults }
      ev.races = [...ev.races.filter((r) => r.race_no !== raceNo), race].sort((a, b) => a.race_no - b.race_no)
    },
    timeline: async (profileId) => timelines[profileId] ?? [],
    async setTime(discordId, displayName, t) {
      const profileId = linked[discordId] ?? null
      const same = (r: StoredTime) => r.discordId === discordId && r.trackId === t.trackId && r.category === t.category && r.nita === t.nita
      const prev = times.filter(same).reduce<number | null>((m, r) => (m === null || r.timeMs < m ? r.timeMs : m), null)
      times = times.filter((r) => !same(r))
      times.push({ profileId, discordId, trackId: t.trackId, category: t.category, nita: t.nita, timeMs: t.timeMs, playerName: profileId ? (names[profileId] ?? profileId) : displayName })
      return prev
    },
    async deleteTime(discordId, trackId, category, nita) {
      const mine = times.filter((r) => r.discordId === discordId && r.trackId === trackId && r.category === category && r.nita === nita)
      times = times.filter((r) => !mine.includes(r))
      return mine.length ? Math.min(...mine.map((r) => r.timeMs)) : null
    },
    async modDeleteTime(actor, targetDiscordId, trackId, category, nita) {
      if (!STAFF.includes(actor)) throw new Error('forbidden: only time editors, moderators and admins can delete other players times')
      return store.deleteTime(targetDiscordId, trackId, category, nita)
    },
    timesOf: async (who, category, nita, trackId) =>
      times.filter((r) => (r.discordId === who.discordId || (who.profileId !== null && r.profileId === who.profileId)) && r.category === category && r.nita === nita && (!trackId || r.trackId === trackId)),
    teamTimes: async (teamId, category, nita, trackId) =>
      times.filter((r) => (TEAM_MEMBERS[teamId] ?? []).includes(r.profileId ?? '') && r.category === category && r.nita === nita && (!trackId || r.trackId === trackId)),
    profileName: async (profileId) => names[profileId] ?? profileId,
    async finishEvent(_actor, id) {
      const ev = events.get(id)!
      if (ev.races.length === 0) throw new Error('invalid: event has no races')
      ev.event.status = 'finished'
    },
  }
  return { store, events, active }
}

const opt = (name: string, value: string | number | boolean): CommandOption => ({ name, type: 3, value })

function command(name: string, options: CommandOption[], user = '111'): Interaction {
  return { type: InteractionType.ApplicationCommand, channel_id: '999', locale: 'es-ES', member: { user: { id: user } }, data: { name, options } }
}

const event = (sub: string, options: CommandOption[] = [], user?: string) =>
  command('event', [{ name: sub, type: 1, options }], user)

// Las respuestas del bot van en inglés por defecto; estos tests comprueban los textos en español, así que lo piden
const SITE: BotOptions = { siteUrl: 'https://mkw-hub.vercel.app', lang: 'es' }
const SITE_DEFAULT: BotOptions = { siteUrl: 'https://mkw-hub.vercel.app' }
const PLAYERS = 'Peckmat = tortelini, Bob, Carl, Dan, Eve, Fay'

describe('handleInteraction', () => {
  it('responde PONG al PING', async () => {
    const { store } = memoryStore()
    expect(await handleInteraction({ type: InteractionType.Ping }, store, SITE)).toEqual({ type: ResponseType.Pong })
  })

  it('una war completa: start, race, sub, fix y finish', async () => {
    const { store, events } = memoryStore()

    const start = await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS), opt('opponent', 'abc')]), store, SITE)
    expect(start).toMatchObject({ type: ResponseType.ChannelMessage, data: { content: expect.stringContaining('War iniciada') } })
    const ev = events.get('ev-1')!
    expect(ev.event).toMatchObject({ team_tag: 'MKH', team_id: 10, opponent_tag: 'abc', opponent_team_id: 20 })

    const race1 = await handleInteraction(command('race', [opt('track', 'rdkp'), opt('positions', 'tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 6')]), store, SITE)
    expect(race1).toMatchObject({ data: { content: expect.stringContaining('Carrera 1 guardada') } })
    expect(race1).toMatchObject({ data: { embeds: [{ title: expect.stringContaining('MKH 61 – 21 abc (+40)') }] } })

    const sub = await handleInteraction(command('sub', [opt('out', 'Fay'), opt('in', 'Gus')]), store, SITE)
    expect(sub).toMatchObject({ data: { content: 'Sustitución: sale Fay, entra Gus.' } })

    // Gus ocupa el hueco 6 de la alineación
    await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', 'tortelini 7 Bob 8 Carl 9 Dan 10 Eve 11 Gus 12')]), store, SITE)
    const gus = events.get('ev-1')!.players.find((p) => p.name === 'Gus')!
    expect(events.get('ev-1')!.races[1].race_results).toContainEqual({ player_id: gus.id, position: 12 })

    const fix = await handleInteraction(command('fix', [{ ...opt('number', 2), type: 4 }, opt('track', 'CC'), opt('positions', 'tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5')]), store, SITE)
    expect(fix).toMatchObject({ data: { content: expect.stringContaining('Carrera 2 corregida') } })
    expect(events.get('ev-1')!.races[1].missing_home).toBe(1)

    const ask = await handleInteraction(event('finish'), store, SITE)
    // La confirmación lleva el resumen con los puntos de cada persona
    expect(ask).toMatchObject({ data: { embeds: [{ title: expect.stringContaining('Resumen del evento'), fields: [{ value: expect.stringContaining('tortelini') }] }] } })
    expect(ask).toMatchObject({ data: { components: [{ components: [{ custom_id: 'finish:ev-1' }, { custom_id: 'cancel:ev-1' }] }] } })
    const done = await handleInteraction(
      { type: InteractionType.MessageComponent, channel_id: '999', member: { user: { id: '111' } }, data: { custom_id: 'finish:ev-1' } },
      store,
      SITE,
    )
    expect(done).toMatchObject({ type: ResponseType.UpdateMessage })
    // Sin los jugadores del rival no hay tabla: solo el marcador
    expect((done as { data: { embeds: unknown[] } }).data.embeds).toHaveLength(1)
    expect(events.get('ev-1')!.event.status).toBe('finished')
  })

  it('errores para el usuario como mensajes efímeros', async () => {
    const { store } = memoryStore()
    const notLinked = await handleInteraction(event('start', [opt('kind', 'lounge')], '222'), store, SITE)
    expect(notLinked).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('No encuentro tu cuenta') } })

    const noEvent = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', '3')]), store, SITE)
    expect(noEvent).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('No hay ningún evento') } })

    const fewPlayers = await handleInteraction(event('start', [opt('kind', 'war'), opt('players', 'A, B')]), store, SITE)
    expect(fewPlayers).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('6 jugadores') } })
  })

  it('no deja abrir otro evento en el canal sin forzar', async () => {
    const { store } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'lounge'), opt('players', 'tortelini')]), store, SITE)
    const again = await handleInteraction(event('start', [opt('kind', 'lounge')]), store, SITE)
    expect(again).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('Ya hay un evento abierto') } })
    const forced = await handleInteraction(event('start', [opt('kind', 'lounge'), opt('force', true)]), store, SITE)
    expect(forced).toMatchObject({ data: { content: expect.stringContaining('Lounge iniciada') } })
  })

  it('en un lounge el jugador es siempre quien lo apunta (no pide nombre)', async () => {
    const { store, events } = memoryStore({ '111': 'prof-1' }, {}, { 'prof-1': 'Peckmat' })
    await handleInteraction(event('start', [opt('kind', 'lounge'), opt('players', 'otro nombre')]), store, SITE)
    expect(events.get('ev-1')!.players.map((p) => p.name)).toEqual(['Peckmat'])
  })

  it('las posiciones de una war valen solo con números (en orden de alineación) o con nombres', async () => {
    const { store } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS)]), store, SITE)
    const numbers = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', '1 2 3 4 5 6')]), store, SITE)
    expect(numbers).toMatchObject({ data: { content: expect.stringContaining('Carrera 1 guardada'), embeds: [{ title: expect.stringContaining('+40') }] } })
    const named = await handleInteraction(command('race', [opt('track', 'rDKP'), opt('positions', 'tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 6')]), store, SITE)
    expect(named).toMatchObject({ data: { content: expect.stringContaining('Carrera 2 guardada'), embeds: [{ fields: expect.arrayContaining([{ name: 'Carreras', value: expect.stringContaining('rDKP') }]) }] } })
    const noNumber = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', 'tortelini 1 Bob')]), store, SITE)
    expect(noNumber).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('Falta la posición de «Bob»') } })
  })

  it('marca una carrera como tramo y la corrección la conserva', async () => {
    const { store, events } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS)]), store, SITE)
    const res = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', 'tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 6'), opt('section', true)]), store, SITE)
    expect(res).toMatchObject({ data: { content: expect.stringContaining('tramo') } })
    expect(events.get('ev-1')!.races[0].is_section).toBe(true)
    const board = res as { data: { embeds: { fields: { value: string }[] }[] } }
    expect(board.data.embeds[0].fields[0].value).toContain('CC*')
    await handleInteraction(command('fix', [{ ...opt('number', 1), type: 4 }, opt('track', 'CC'), opt('positions', 'tortelini 2 Bob 1 Carl 3 Dan 4 Eve 5 Fay 6')]), store, SITE)
    expect(events.get('ev-1')!.races[0].is_section).toBe(true)
    await handleInteraction(command('fix', [{ ...opt('number', 1), type: 4 }, opt('track', 'CC'), opt('positions', 'tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 6'), opt('section', false)]), store, SITE)
    expect(events.get('ev-1')!.races[0].is_section).toBe(false)
  })

  it('autocompleta los nombres de las posiciones sin repetir a quien ya tiene puesto', async () => {
    const { store } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS)]), store, SITE)
    const ask = (value: string) =>
      handleInteraction({ type: InteractionType.Autocomplete, channel_id: '999', data: { name: 'race', options: [{ name: 'positions', type: 3, value, focused: true }] } }, store, SITE)
    const first = await ask('')
    expect((first as { data: { choices: unknown[] } }).data.choices).toHaveLength(6)
    const next = await ask('tortelini 1 Bob 2 ')
    const values = (next as { data: { choices: { value: string }[] } }).data.choices.map((c) => c.value)
    expect(values).toEqual(['tortelini 1 Bob 2 Carl ', 'tortelini 1 Bob 2 Dan ', 'tortelini 1 Bob 2 Eve ', 'tortelini 1 Bob 2 Fay '])
  })

  const RIVALS = 'R1, R2, R3, R4, R5, R6'
  const WITH_RIVALS = 'tortelini 1 Bob 3 Carl 5 Dan 7 Eve 9 Fay 11 R1 2 R2 4 R3 6 R4 8 R5 10 R6 12'

  it('apunta también a los jugadores del rival y al terminar la war hace la tabla completa', async () => {
    const { store, events } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS), opt('opponent', 'abc'), opt('opponent_players', RIVALS)]), store, SITE)
    expect(events.get('ev-1')!.event.opponent_players).toEqual(['R1', 'R2', 'R3', 'R4', 'R5', 'R6'])
    const race = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', WITH_RIVALS)]), store, SITE)
    expect(race).toMatchObject({ data: { content: expect.stringContaining('Carrera 1 guardada') } })
    expect(events.get('ev-1')!.races[0].opponent_results).toHaveLength(6)
    await handleInteraction(command('race', [opt('track', 'rDKP'), opt('positions', WITH_RIVALS)]), store, SITE)
    const done = await handleInteraction(
      { type: InteractionType.MessageComponent, channel_id: '999', member: { user: { id: '111' } }, data: { custom_id: 'finish:ev-1' } },
      store,
      SITE,
    )
    const embeds = (done as { data: { embeds: { image?: { url: string } }[] } }).data.embeds
    expect(embeds).toHaveLength(2)
    expect(embeds[1].image?.url).toContain('/api/table?d=')
  })

  it('si solo algunas carreras llevan a los rivales con nombre, no hay tabla', async () => {
    const { store } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS), opt('opponent_players', RIVALS)]), store, SITE)
    await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', WITH_RIVALS)]), store, SITE)
    await handleInteraction(command('race', [opt('track', 'rDKP'), opt('positions', '1 3 5 7 9 11')]), store, SITE)
    const done = await handleInteraction(
      { type: InteractionType.MessageComponent, channel_id: '999', member: { user: { id: '111' } }, data: { custom_id: 'finish:ev-1' } },
      store,
      SITE,
    )
    expect((done as { data: { embeds: unknown[] } }).data.embeds).toHaveLength(1)
  })

  it('rechaza rivales incompletos o posiciones repetidas entre los dos equipos', async () => {
    const { store } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS), opt('opponent_players', RIVALS)]), store, SITE)
    const few = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', 'tortelini 1 Bob 3 Carl 5 Dan 7 Eve 9 Fay 11 R1 2')]), store, SITE)
    expect(few).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('hacen falta 6') } })
    const dup = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', 'tortelini 1 Bob 3 Carl 5 Dan 7 Eve 9 Fay 11 R1 1 R2 4 R3 6 R4 8 R5 10 R6 12')]), store, SITE)
    expect(dup).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('repetida') } })
  })

  it('el buscador de posiciones también sugiere a los rivales', async () => {
    const { store } = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS), opt('opponent_players', RIVALS)]), store, SITE)
    const res = await handleInteraction({ type: InteractionType.Autocomplete, channel_id: '999', data: { name: 'race', options: [{ name: 'positions', type: 3, value: 'r', focused: true }] } }, store, SITE)
    const values = (res as { data: { choices: { value: string }[] } }).data.choices.map((c) => c.value)
    expect(values).toContain('R1 ')
    expect(values).toContain('Carl ')
  })

  it('autocompleta pistas', async () => {
    const { store } = memoryStore()
    const res = await handleInteraction(
      { type: InteractionType.Autocomplete, data: { name: 'race', options: [{ name: 'track', type: 3, value: 'dkp', focused: true }] } },
      store,
      SITE,
    )
    expect(res).toMatchObject({ type: ResponseType.AutocompleteResult, data: { choices: [{ value: 'rDKP' }, { value: 'rDKP2' }] } })
  })
})

const change = (n: number, over: Partial<LoungeChange> = {}): LoungeChange => ({
  changeId: n,
  season: 3,
  time: `2026-10-${String(n + 1).padStart(2, '0')}T20:00:00Z`,
  newMmr: 5000 + n * 10,
  delta: 10,
  reason: 'Table',
  score: 80,
  partnerScores: [70],
  partnerIds: [900 + n],
  partnerMmrs: [4900],
  partnerNames: ['Partner'],
  rank: 1,
  tier: 'B',
  numTeams: 6,
  numPlayers: 12,
  ...over,
})

const SUMMARY: LoungeSummary = {
  name: 'Peckmat',
  season: 3,
  mmr: 5050,
  maxMmr: 5050,
  overallRank: 120,
  totalPlayers: 4000,
  rankName: 'Gold',
  changes: [change(1), change(2), change(3, { tier: 'SQ', score: 90, partnerScores: [60] }), change(4, { season: 2 })],
}

describe('/stats', () => {
  const stats = (options: CommandOption[] = []) => command('stats', options)

  const imageOf = (res: unknown) => new URL((res as { data: { embeds: { image: { url: string } }[] } }).data.embeds[0].image.url)

  it('por defecto manda la tarjeta del Lounge como imagen, con una línea de texto', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, { '7': SUMMARY, '9': { ...SUMMARY, name: 'Sin Web' } })
    const res = await handleInteraction(stats(), store, SITE)
    // La temporada 2 no cuenta: solo las 3 mesas de la 3
    expect(res).toMatchObject({ data: { embeds: [{ title: 'Peckmat · Lounge', description: 'Season 3 · 5030 MMR · 3 events · 100% wins' }] } })
    const image = imageOf(res)
    expect(image.origin + image.pathname).toBe('https://mkw-hub.vercel.app/api/table')
    expect(Object.fromEntries(image.searchParams)).toMatchObject({ kind: 'lounge', l: '7', design: 'official', lang: 'en' })
    expect(image.searchParams.get('v')).toMatch(/^\d+$/)
    expect(image.searchParams.has('season')).toBe(false)
  })

  it('season=0 son todas las temporadas, y el diseño se elige con design', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, { '7': SUMMARY, '9': { ...SUMMARY, name: 'Sin Web' } })
    const all = await handleInteraction(stats([{ name: 'season', type: 4, value: 0 }, opt('design', 'lava')]), store, SITE)
    expect(all).toMatchObject({ data: { embeds: [{ description: expect.stringContaining('All seasons · 5040 MMR · 4 events') }] } })
    expect(imageOf(all).searchParams.get('season')).toBe('0')
    expect(imageOf(all).searchParams.get('design')).toBe('lava')
  })

  it('una temporada sin eventos avisa en vez de mandar una imagen vacía', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, { '7': SUMMARY, '9': { ...SUMMARY, name: 'Sin Web' } })
    const none = await handleInteraction(stats([{ name: 'season', type: 4, value: 1 }]), store, SITE)
    expect(none).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('no tiene eventos') } })
  })

  it('no hace falta estar en MKW Hub: basta con tener el Discord en el Lounge', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, { '9': { ...SUMMARY, name: 'Sin Web' } })
    const res = await handleInteraction(command('stats', [], '333'), store, SITE)
    expect(res).toMatchObject({ data: { embeds: [{ title: 'Sin Web · Lounge' }] } })
    expect(imageOf(res).searchParams.get('l')).toBe('9')
    // y se puede mirar a otra persona con la opción player
    const other = await handleInteraction(stats([{ name: 'player', type: 6, value: '333' }]), store, SITE)
    expect(imageOf(other).searchParams.get('l')).toBe('9')
  })

  it('una ficha recién creada (sin datos aún) manda la tarjeta: la imagen descarga los datos', async () => {
    const { store } = memoryStore()
    const res = await handleInteraction(stats(), store, SITE)
    expect(res).toMatchObject({ data: { embeds: [{ title: 'Peckmat · Lounge', image: { url: expect.stringContaining('l=7') } }] } })
  })

  it('sin cuenta en el Lounge avisa, y mode=tracks usa las pistas', async () => {
    const { store } = memoryStore()
    const none = await handleInteraction(command('stats', [], '999'), store, SITE)
    expect(none).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('no tiene cuenta en el Lounge') } })
    const tracks = await handleInteraction(stats([opt('mode', 'tracks')]), store, SITE)
    expect(tracks).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('no tiene carreras') } })
  })
})

describe('/show_ach', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ eventId: `e${Math.floor(i / 12)}`, kind: 'lounge' as const, trackId: `t${i % 12}`, position: 1, raceNo: (i % 12) + 1, date: '2026-10-01T10:00:00Z', racers: 12, verified: true }))
  const embedOf = (r: unknown) => (r as { data: { embeds: { title: string; fields: { value: string }[] }[] } }).data.embeds[0]

  it('por defecto enseña el de mayor nivel que esté más cerca del siguiente, de quien lo pide', async () => {
    const { store } = memoryStore(undefined, { 'profile-1': rows }, { 'profile-1': 'Peckmat' })
    const res = await handleInteraction(command('show_ach', []), store, SITE)
    // 5 eventos limpios (nivel oro, el más alto sin completar) gana a las victorias (plata)
    expect(embedOf(res).title).toBe('Evento limpio · Peckmat')
    expect(embedOf(res).fields[0].value).toContain('Oro')
  })

  it('se elige logro y persona; un logro desconocido avisa', async () => {
    const { store } = memoryStore({ '111': 'profile-1', '222': 'profile-2' }, { 'profile-2': rows }, { 'profile-1': 'Peckmat', 'profile-2': 'Bob' })
    const res = await handleInteraction(command('show_ach', [opt('achievement', 'podiums'), { name: 'player', type: 6, value: '222' }]), store, SITE)
    expect(embedOf(res).title).toBe('Habitual del podio · Bob')
    const bad = await handleInteraction(command('show_ach', [opt('achievement', 'zzzz')]), store, SITE)
    expect(bad).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('zzzz') } })
  })
})

describe('/table', () => {
  /** Abre /table con los dos equipos y devuelve lo que se envía al rellenar la ventana (los campos que no se mandan van vacíos) */
  async function fill(team_1: string, team_2: string, fields: Record<string, string>, user = '111') {
    const { store } = memoryStore()
    const opened = (await handleInteraction(command('table', [opt('team_1', team_1), opt('team_2', team_2)], user), store, SITE)) as { type: number; data: { custom_id: string } }
    expect(opened.type).toBe(9)
    const modal: Interaction = {
      type: InteractionType.ModalSubmit,
      channel_id: '999',
      member: { user: { id: user } },
      data: { custom_id: opened.data.custom_id, components: Object.entries(fields).map(([custom_id, value]) => ({ components: [{ custom_id, value }] })) },
    }
    return handleInteraction(modal, store, SITE)
  }
  type Embeds = { data: { embeds: { url: string; description: string; image: { url: string } }[]; components: { components: { style: number; url: string; label: string }[] }[] } }

  it('los dos equipos son obligatorios en el comando y la ventana trae el resto de la plantilla', async () => {
    const { store } = memoryStore()
    const res = await handleInteraction(command('table', [opt('team_1', 'team:10'), opt('team_2', 'abc')]), store, SITE)
    const data = res as { type: number; data: { title: string; components: { components: { custom_id: string; label: string; value?: string; placeholder?: string }[] }[] } }
    expect(data.type).toBe(9)
    expect(data.data.title).toBe('MKH vs ABC')
    const fields = data.data.components.map((r) => r.components[0])
    expect(fields.map((f) => f.custom_id)).toEqual(['options', 'homePlayers', 'awayPlayers'])
    expect(fields[1].label).toBe('MKH: jugadores y puntos')
    // Los ejemplos son placeholder (en gris, se sustituyen al escribir): ninguno viene como texto ya escrito
    expect(fields.every((f) => f.value === undefined && !!f.placeholder)).toBe(true)
    expect(fields[1].placeholder).toContain('Peckmat 85')
    // Sin equipos no se abre nada
    const none = await handleInteraction(command('table', []), store, SITE)
    expect(none).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('Indica los dos equipos') } })
  })

  it('no hace falta estar registrado en la web (999 no tiene perfil)', async () => {
    const res = await fill('team:10', 'abc', { homePlayers: 'A 85\nB 70', awayPlayers: '' }, '999')
    expect(res).toMatchObject({ data: { embeds: [{ title: 'MKH vs ABC' }] } })
    expect((res as { data: { flags?: number } }).data.flags).toBeUndefined()
  })

  it('el equipo elegido da su tag, nombre y logo; y el botón abre el editor', async () => {
    const res = await fill('team:10', 'team:20', { homePlayers: 'Peckmat 85\nBob = 70\nC 1\nD 1\nE 1\nF 1', awayPlayers: 'X 15+12+10\nY 50' })
    expect(res).toMatchObject({
      data: {
        embeds: [
          {
            title: 'MKH vs ABC',
            description: expect.stringContaining('**MKH** 159 – 87 **ABC**  (+72)'),
            author: { name: 'MKH · MKW Hub' },
            footer: { text: 'ABC · Alphabet' },
          },
        ],
      },
    })
    const data = (res as Embeds).data
    const image = new URL(data.embeds[0].image.url)
    expect(image.origin + image.pathname).toBe('https://mkw-hub.vercel.app/api/table')
    expect(image.searchParams.get('lh')).toBe('https://www.mkcentral.com/logo/10.png')
    expect(image.searchParams.get('design')).toBe('official')
    expect(data.components[0].components[0]).toMatchObject({ style: 5, label: 'Abrir en el editor', url: data.embeds[0].url })
    expect(data.embeds[0].url).toContain('https://mkw-hub.vercel.app/t?d=')
  })

  it('escribir el nombre o el tag de un equipo de la web también lo encuentra', async () => {
    const res = await fill('alphabet', 'MKW Hub', { homePlayers: 'A 10', awayPlayers: 'B 5' })
    expect(res).toMatchObject({ data: { embeds: [{ title: 'ABC vs MKH', author: { name: 'ABC · Alphabet' } }] } })
  })

  it('título, diseño y fondo van en la primera caja, en cualquier orden', async () => {
    const bg = 'https://cdn.discordapp.com/attachments/1/2/fondo.png?ex=1'
    const res = await fill('team:10', 'abc', { options: `Final del torneo\nVersus\n${bg}`, homePlayers: 'A 10', awayPlayers: 'B 5' })
    expect(res).toMatchObject({ data: { embeds: [{ title: 'Final del torneo', image: { url: expect.stringContaining('&design=versus&') } }] } })
    const data = (res as Embeds).data
    expect(new URL(data.embeds[0].image.url).searchParams.get('bg')).toBe(bg)
    // El editor se abre con el mismo diseño
    const d = new URL(data.embeds[0].url).searchParams.get('d')!
    expect(JSON.parse(Buffer.from(d.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()).d.p).toBe('versus')
    // Sin nada: título por defecto, diseño oficial y sin fondo
    const plain = await fill('team:10', 'abc', { options: '', homePlayers: 'A 10', awayPlayers: '' })
    expect(plain).toMatchObject({ data: { embeds: [{ title: 'MKH vs ABC', image: { url: expect.stringContaining('&design=official&') } }] } })
    expect(new URL((plain as Embeds).data.embeds[0].image.url).searchParams.has('bg')).toBe(false)
  })

  it('un equipo que no está en la web se usa tal cual como tag', async () => {
    const res = await fill('team:20', 'RKL-2', { homePlayers: 'A 10', awayPlayers: 'B 5' })
    expect(res).toMatchObject({ data: { embeds: [{ title: 'ABC vs RKL-2', author: { name: 'ABC · Alphabet' } }] } })
  })

  it('avisa si un jugador no tiene puntos o no hay jugadores', async () => {
    const bad = await fill('team:10', 'abc', { homePlayers: 'Peckmat 85\nBob', awayPlayers: '' })
    expect(bad).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('«Bob»') } })
    const noPlayers = await fill('team:10', 'abc', { homePlayers: '', awayPlayers: '' })
    expect(noPlayers).toMatchObject({ data: { flags: EPHEMERAL } })
  })

  it('autocompleta equipos por nombre o tag, y los tuyos si no escribes nada', async () => {
    const { store } = memoryStore()
    const ask = (value: string, name = 'team_1') =>
      handleInteraction({ type: InteractionType.Autocomplete, member: { user: { id: '111' } }, data: { name: 'table', options: [{ name, type: 3, value, focused: true }] } }, store, SITE)
    expect(await ask('alpha')).toMatchObject({ data: { choices: [{ name: 'Alphabet [ABC]', value: 'team:20' }] } })
    expect(await ask('', 'team_2')).toMatchObject({ data: { choices: [{ value: 'team:10' }] } })
  })
})

describe('/delete', () => {
  const press = (customId: string, user = '111'): Interaction => ({
    type: InteractionType.MessageComponent,
    channel_id: '999',
    locale: 'es-ES',
    member: { user: { id: user } },
    data: { custom_id: customId },
  })
  const del = (sub: string, options: CommandOption[] = []) => command('delete', [{ name: sub, type: 1, options }])

  async function warWithRaces() {
    const ctx = memoryStore()
    await handleInteraction(event('start', [opt('kind', 'war'), opt('players', PLAYERS)]), ctx.store, SITE)
    await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', 'tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 6')]), ctx.store, SITE)
    await handleInteraction(command('race', [opt('track', 'rDKP'), opt('positions', 'tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 6')]), ctx.store, SITE)
    return ctx
  }

  it('borra una carrera tras confirmar', async () => {
    const { store, events } = await warWithRaces()
    const ask = await handleInteraction(del('race', [{ name: 'number', type: 4, value: 1 }]), store, SITE)
    expect(ask).toMatchObject({ data: { content: expect.stringContaining('¿Borrar la carrera 1'), components: [{ components: [{ custom_id: 'delrace:ev-1:1' }, { custom_id: 'cancel:ev-1' }] }] } })
    expect(events.get('ev-1')!.races).toHaveLength(2)

    const done = await handleInteraction(press('delrace:ev-1:1'), store, SITE)
    expect(done).toMatchObject({ type: ResponseType.UpdateMessage, data: { content: 'Carrera 1 borrada.' } })
    expect(events.get('ev-1')!.races.map((r) => r.race_no)).toEqual([2])
  })

  it('cancelar no borra nada, y una carrera inexistente avisa', async () => {
    const { store, events } = await warWithRaces()
    const none = await handleInteraction(del('race', [{ name: 'number', type: 4, value: 9 }]), store, SITE)
    expect(none).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('no tiene la carrera 9') } })
    const cancelled = await handleInteraction(press('cancel:ev-1'), store, SITE)
    expect(cancelled).toMatchObject({ data: { content: 'Cancelado.' } })
    expect(events.get('ev-1')!.races).toHaveLength(2)
  })

  it('borra el evento del canal y quita el evento activo', async () => {
    const { store, events, active } = await warWithRaces()
    const ask = await handleInteraction(del('event'), store, SITE)
    expect(ask).toMatchObject({ data: { content: expect.stringContaining('2 carreras'), components: [{ components: [{ custom_id: 'delevent:ev-1' }, { custom_id: 'cancel:ev-1' }] }] } })
    const done = await handleInteraction(press('delevent:ev-1'), store, SITE)
    expect(done).toMatchObject({ data: { content: 'Evento borrado.' } })
    expect(events.has('ev-1')).toBe(false)
    expect(active.has('999')).toBe(false)
  })

  it('un evento finalizado solo lo borra un administrador', async () => {
    const { store, events } = await warWithRaces()
    events.get('ev-1')!.event.status = 'finished'
    const res = await handleInteraction(press('delevent:ev-1'), store, SITE)
    expect(res).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('administrador') } })
    expect(events.has('ev-1')).toBe(true)
  })
})

describe('/compare mode:lounge', () => {
  const compare = (options: CommandOption[]) => command('compare', [opt('mode', 'lounge'), ...options])
  const player = (id: string): CommandOption => ({ name: 'player', type: 6, value: id })
  const withUsers = (i: Interaction): Interaction => ({ ...i, data: { ...i.data, resolved: { users: { '333': { id: '333', username: 'sinweb' } } } } })
  const field = (res: unknown) => (res as { data: { embeds: { description: string; image: { url: string } }[] } }).data.embeds[0]

  // Peckmat (7) y Sin Web (9) comparten 2 mesas (mismo tier/equipos y la misma hora); cada uno tiene además una mesa suya
  const mine = { ...SUMMARY, mmr: 5200, maxMmr: 5300, changes: [change(1, { score: 90, place: 2 }), change(2, { score: 70, place: 5 }), change(5, { score: 100, place: 1, time: '2026-10-20T20:00:00Z', tier: 'A' })] }
  const theirs = {
    ...SUMMARY,
    name: 'Sin Web',
    mmr: 4800,
    maxMmr: 4900,
    changes: [change(11, { score: 80, place: 4, time: change(1).time }), change(12, { score: 85, place: 3, time: change(2).time }), change(13, { score: 60, place: 9, time: '2026-10-25T20:00:00Z', tier: 'C' })],
  }

  it('por defecto compara solo los eventos en los que estáis los dos', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, { '7': mine, '9': theirs })
    const res = await handleInteraction(withUsers(compare([player('333')])), store, SITE)
    const e = field(res)
    expect(e.description).toContain('Eventos del Lounge en los que estáis los dos: 2')
    // En la primera mesa hizo más puntos Peckmat (90 vs 80) y en la segunda Sin Web (85 vs 70)
    expect(e.description).toContain('Peckmat hizo más puntos en 1 de 2 eventos; Sin Web, en 1.')
    const image = new URL(e.image.url)
    expect(image.searchParams.get('kind')).toBe('compare')
    expect(image.searchParams.get('m')).toBe('lounge')
    expect(image.searchParams.get('l')).toBe('7')
    expect(image.searchParams.get('o')).toBe('9')
    // Solo cuentan esos 2 eventos: media 80 de Peckmat y 82.5 de Sin Web; el MMR y el máximo son los generales
    const m = loungeCompareModel({ name: 'Peckmat', summary: mine }, { name: 'Sin Web', summary: theirs }, 'es')!
    const row = (label: string) => m.rows.find((r) => r.label === label)!
    expect(row('Eventos')).toMatchObject({ a: '2', b: '2' })
    expect(row('Media de puntos')).toMatchObject({ a: '80.0', b: '82.5', better: 'b' })
    expect(row('MMR máximo')).toMatchObject({ a: '5300', b: '5130', better: 'a' })
  })

  it('si no habéis coincidido en ninguna mesa, compara las estadísticas generales', async () => {
    const solo = { ...theirs, changes: [change(13, { score: 60, place: 9, time: '2026-10-25T20:00:00Z', tier: 'C' })] }
    const { store } = memoryStore(undefined, undefined, undefined, { '7': mine, '9': solo })
    const e = field(await handleInteraction(withUsers(compare([player('333')])), store, SITE))
    expect(e.description).toContain('Sin eventos en común')
    expect(loungeCompareModel({ name: 'Peckmat', summary: mine }, { name: 'Sin Web', summary: solo }, 'es')!.rows.find((r) => r.label === 'Eventos')).toMatchObject({ a: '3', b: '1' })
  })

  it('events limita a los últimos N eventos', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, { '7': mine, '9': theirs })
    const e = field(await handleInteraction(withUsers(compare([player('333'), opt('events', 1)])), store, SITE))
    expect(e.description).toContain('los dos: 1')
    expect(e.description).toContain('últimos 1 eventos')
  })

  it('relation separa los eventos en los que fuisteis compañeros de los de rivales', async () => {
    // En el primer evento Sin Web (id 9) era compañero de Peckmat; en el segundo, rival
    const withMate = { ...mine, changes: [change(1, { score: 90, place: 2, partnerIds: [9], delta: 20 }), ...mine.changes.slice(1)] }
    const { store } = memoryStore(undefined, undefined, undefined, { '7': withMate, '9': theirs })
    const team = field(await handleInteraction(withUsers(compare([player('333'), opt('relation', 'team')])), store, SITE))
    expect(team.description).toContain('Eventos del Lounge como compañeros de equipo: 1')
    expect(new URL(team.image.url).searchParams.get('rel')).toBe('team')
    const opp = field(await handleInteraction(withUsers(compare([player('333'), opt('relation', 'opponents')])), store, SITE))
    expect(opp.description).toContain('como rivales: 1')
    // El modelo de compañeros suma lo ganado entre los dos y lo dice en la nota
    const m = loungeCompareModel({ name: 'Peckmat', summary: withMate, id: 7 }, { name: 'Sin Web', summary: theirs, id: 9 }, 'es', undefined, 'team')!
    expect(m.note).toContain('Juntos: 1-0 · +30 MMR entre los dos')
    expect(m.rows.find((r) => r.label === 'Eventos')).toMatchObject({ a: '1', b: '1' })
    // Sin eventos así no se cae a las estadísticas generales: se avisa
    const { store: other } = memoryStore(undefined, undefined, undefined, { '7': mine, '9': theirs })
    const none = await handleInteraction(withUsers(compare([player('333'), opt('relation', 'team')])), other, SITE)
    expect(none).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('no tienen eventos del Lounge en común') } })
  })

  it('no hace falta estar en MKW Hub y no se puede comparar contra uno mismo', async () => {
    const { store } = memoryStore({}, undefined, undefined, { '7': mine, '9': theirs })
    const ok = await handleInteraction(withUsers(compare([player('333')])), store, SITE)
    expect(ok).toMatchObject({ data: { embeds: [{ title: 'Peckmat vs Sin Web · Lounge' }] } })
    const self = await handleInteraction({ ...compare([{ name: 'player', type: 6, value: '111' }]), data: { name: 'compare', options: [opt('mode', 'lounge'), { name: 'player', type: 6, value: '111' }], resolved: { users: { '111': { id: '111', username: 'yo' } } } } }, store, SITE)
    expect(self).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('otra persona') } })
  })

  it('el modo por pistas sigue siendo el de por defecto', async () => {
    const { store } = memoryStore()
    const res = await handleInteraction(withUsers(command('compare', [player('333')])), store, SITE)
    expect((res as { data: { content?: string } }).data.content ?? '').not.toContain('Lounge')
  })
})

describe('/last', () => {
  const ev = (n: number): LastSummary['events'][number] => ({
    changeId: n,
    date: `2026-11-${String(n).padStart(2, '0')}T20:00:00Z`,
    tier: 'SQ',
    score: 90,
    rank: 1,
    place: 2,
    delta: 12,
    newMmr: 8002,
    mode: '6v6',
    partnerAvg: 70,
  })
  const SUMMARY_LAST: LastSummary = { name: 'Peckmat', mmr: 8002, peak: 8100, total: 9, events: [ev(9), ev(8), ev(7), ev(6), ev(5), ev(4), ev(3)] }
  const last = (options: CommandOption[] = []) => command('last', options)
  const imageOf = (res: unknown) => new URL((res as { data: { embeds: { image: { url: string } }[] } }).data.embeds[0].image.url)

  it('por defecto manda los 10 últimos eventos del Lounge como tarjeta', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, undefined, { '7': SUMMARY_LAST })
    const res = await handleInteraction(last(), store, SITE)
    expect(res).toMatchObject({ data: { embeds: [{ title: 'Peckmat · Last events', description: 'Showing 7 of 9 Lounge events' }] } })
    const image = imageOf(res)
    expect(image.origin + image.pathname).toBe('https://mkw-hub.vercel.app/api/table')
    expect(Object.fromEntries(image.searchParams)).toMatchObject({ kind: 'lounge', l: '7', last: '10', design: 'official', lang: 'en' })
  })

  it('count elige cuántos, sin tope; design elige el diseño', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, undefined, { '7': SUMMARY_LAST })
    const two = await handleInteraction(last([{ name: 'count', type: 4, value: 2 }, opt('design', 'neon')]), store, SITE)
    expect(two).toMatchObject({ data: { embeds: [{ description: 'Showing 2 of 9 Lounge events' }] } })
    expect(imageOf(two).searchParams.get('last')).toBe('2')
    expect(imageOf(two).searchParams.get('design')).toBe('neon')
    // Sin límite: 100 se pide tal cual (y se enseñan las que haya)
    const many = await handleInteraction(last([{ name: 'count', type: 4, value: 100 }]), store, SITE)
    expect(imageOf(many).searchParams.get('last')).toBe('100')
    expect(many).toMatchObject({ data: { embeds: [{ description: 'Showing 7 of 9 Lounge events' }] } })
  })

  it('/last_list manda la gráfica y la tabla con tope de 15', async () => {
    const { store } = memoryStore(undefined, undefined, undefined, undefined, { '7': SUMMARY_LAST })
    const def = await handleInteraction(command('last_list', []), store, SITE)
    expect(Object.fromEntries(imageOf(def).searchParams)).toMatchObject({ kind: 'last', l: '7', count: '10' })
    const many = await handleInteraction(command('last_list', [{ name: 'count', type: 4, value: 100 }]), store, SITE)
    expect(imageOf(many).searchParams.get('count')).toBe('15')
  })

  it('sin cuenta en el Lounge avisa en vez de mandar una imagen vacía', async () => {
    const { store } = memoryStore()
    const none = await handleInteraction(command('last', [], '999'), store, SITE)
    expect(none).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('no tiene cuenta en el Lounge') } })
  })
})

describe('contrarreloj', () => {
  const people = { '111': 'profile-1', '222': 'profile-2' }
  const names = { 'profile-1': 'Peckmat', 'profile-2': 'Bob' }
  const flag = (name: string, value: boolean): CommandOption => ({ name, type: 5, value })
  const call = (name: string, options: CommandOption[], user = '111') => command(name, options, user)
  const run = (store: BotStore, i: Interaction) => handleInteraction(i, store, SITE_DEFAULT)
  type Out = { data: { content?: string; flags?: number; embeds: { title: string; description: string; color: number; author?: { name: string }; thumbnail?: { url: string }; image?: unknown; footer?: { text: string } }[] } }
  const embed = (r: unknown) => (r as Out).data.embeds[0]

  it('/time guarda el tiempo y uno nuevo sustituye al anterior', async () => {
    const { store } = memoryStore(people, {}, names)
    const first = await run(store, call('time', [opt('track', 'rDKP'), opt('time', '1:23.456')]))
    expect((first as Out).data.content).toContain('Time saved')
    expect(embed(first).description).toBe('Peckmat - `1:23.456`')
    const second = await run(store, call('time', [opt('track', 'rDKP'), opt('time', '1:22.000')]))
    expect((second as Out).data.content).toContain('replaces 1:23.456')
    const shown = await run(store, call('display_time', [opt('track', 'rDKP')]))
    expect(embed(shown)).toMatchObject({ title: 'rDKP', description: 'Peckmat - `1:22.000`' })
  })

  it('cualquiera sube tiempos sin estar registrado; el staff puede borrar los de otros, los demás no', async () => {
    const { store } = memoryStore({ '111': 'profile-1', '222': 'profile-2' }, {}, { 'profile-1': 'Peckmat', 'profile-2': 'Bob' })
    const anon = (name: string, options: CommandOption[]): Interaction => ({ ...call(name, options, '555'), member: { user: { id: '555', username: 'newbie', global_name: 'Newbie' } } })
    const saved = await run(store, anon('time', [opt('track', 'rDKP'), opt('time', '1:30.000')]))
    expect((saved as Out).data.content).toContain('Time saved')
    expect(embed(saved).description).toBe('Newbie - `1:30.000`')
    const shown = await run(store, anon('display_time', [opt('track', 'rDKP')]))
    expect(embed(shown).description).toBe('Newbie - `1:30.000`')
    const other = { name: 'player', type: 6, value: '555' }
    // 222 no tiene permisos: no puede borrar el tiempo de 555
    const denied = await run(store, call('delete_time', [opt('track', 'rDKP'), other], '222'))
    expect((denied as Out).data.flags).toBe(EPHEMERAL)
    // 111 es staff
    const done = await run(store, call('delete_time', [opt('track', 'rDKP'), other], '111'))
    expect((done as Out).data.content).toContain('deleted')
    const gone = await run(store, anon('display_time', [opt('track', 'rDKP')]))
    expect((gone as Out).data.flags).toBe(EPHEMERAL)
  })

  it('el embed lleva la miniatura de la pista y a la izquierda el color de su placa', async () => {
    const { store } = memoryStore(people, {}, names)
    await run(store, call('time', [opt('track', 'rDKP'), opt('time', '1:23.456')]))
    const shown = embed(await run(store, call('display_time', [opt('track', 'rDKP')])))
    expect(shown.thumbnail).toEqual({ url: 'https://mkw-hub.vercel.app/tracks/rDKP.webp' })
    expect(shown.image).toBeUndefined()
    // rDKP: placa #a9d4ee
    expect(shown.color).toBe(0xa9d4ee)
    // Otra pista, otro color
    await run(store, call('time', [opt('track', 'CC'), opt('time', '1:30.000')]))
    expect(embed(await run(store, call('display_time', [opt('track', 'CC')]))).color).toBe(0x63a0e3)
  })

  it('la categoría normal no se nombra; NITA y FLAP sí, y son tiempos aparte', async () => {
    const { store } = memoryStore(people, {}, names)
    await run(store, call('time', [opt('track', 'CC'), opt('time', '1:30.000')]))
    await run(store, call('time', [opt('track', 'CC'), opt('time', '1:20.000'), flag('nita', true)]))
    await run(store, call('time', [opt('track', 'CC'), opt('time', '0:35.500'), flag('flap', true)]))
    await run(store, call('time', [opt('track', 'CC'), opt('time', '0:30.250'), flag('flap', true), flag('nita', true)]))
    const title = async (...opts: CommandOption[]) => embed(await run(store, call('display_time', [opt('track', 'CC'), ...opts])))
    expect(await title()).toMatchObject({ title: 'CC', description: 'Peckmat - `1:30.000`' })
    expect(await title(flag('nita', true))).toMatchObject({ title: 'CC - NITA', description: 'Peckmat - `1:20.000`' })
    expect(await title(flag('flap', true))).toMatchObject({ title: 'CC - FLAP', description: 'Peckmat - `0:35.500`' })
    expect(await title(flag('flap', true), flag('nita', true))).toMatchObject({ title: 'CC - NITA FLAP', description: 'Peckmat - `0:30.250`' })
    const text = JSON.stringify(await title())
    expect(text).not.toMatch(/150|Shrooms/i)
  })

  it('valida el tiempo y la prueba', async () => {
    const { store } = memoryStore(people, {}, names)
    const bad = await run(store, call('time', [opt('track', 'CC'), opt('time', 'rápido')]))
    expect((bad as Out).data).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining('I can’t read the time') })
    const proof = await run(store, call('time', [opt('track', 'CC'), opt('time', '1:30.000'), opt('proof', 'http://x.test')]))
    expect((proof as Out).data).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining('https://') })
  })

  it('/display_time de otro jugador y de un equipo: lista numerada de mejor a peor, con miniatura', async () => {
    const { store } = memoryStore(people, {}, names)
    await run(store, call('time', [opt('track', 'rDKP'), opt('time', '1:23.000')]))
    await run(store, call('time', [opt('track', 'rDKP'), opt('time', '1:20.500')], '222'))
    const other = await run(store, call('display_time', [opt('track', 'rDKP'), { name: 'player', type: 6, value: '222' }]))
    expect(embed(other)).toMatchObject({ title: 'rDKP', description: 'Bob - `1:20.500`' })
    const team = embed(await run(store, call('display_time', [opt('track', 'rDKP'), opt('team', 'team:10')])))
    expect(team.description).toBe('1. Bob - `1:20.500`\n2. Peckmat - `1:23.000`')
    expect(team.thumbnail).toBeDefined()
    expect(team.author).toEqual({ name: 'MKH · MKW Hub' })
  })

  it('/display_all_times: el tuyo y, de un equipo, el mejor de cada pista con su jugador', async () => {
    const { store } = memoryStore(people, {}, names)
    await run(store, call('time', [opt('track', 'rDKP'), opt('time', '1:23.000')]))
    await run(store, call('time', [opt('track', 'CC'), opt('time', '1:40.000')]))
    await run(store, call('time', [opt('track', 'rDKP'), opt('time', '1:20.500')], '222'))
    const mine = embed(await run(store, call('display_all_times', [])))
    expect(mine.title).toBe('Peckmat')
    expect(mine.footer?.text).toContain('2 of')
    expect(mine.description).toContain('rDKP - `1:23.000`')
    const team = embed(await run(store, call('display_all_times', [opt('team', 'team:10')]))).description
    expect(team).toContain('rDKP - `1:20.500` Bob')
    expect(team).toContain('CC - `1:40.000` Peckmat')
  })

  it('/delete_time borra el tuyo y avisa si no hay', async () => {
    const { store } = memoryStore(people, {}, names)
    await run(store, call('time', [opt('track', 'CC'), opt('time', '1:30.000')]))
    const done = await run(store, call('delete_time', [opt('track', 'CC')]))
    expect((done as Out).data.content).toContain('Time deleted')
    const none = await run(store, call('delete_time', [opt('track', 'CC')]))
    expect((none as Out).data).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining('no time of yours') })
    const empty = await run(store, call('display_all_times', []))
    expect((empty as Out).data).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining('has no times') })
  })

  it('el buscador de equipos también sirve en display_time y display_all_times', async () => {
    const { store } = memoryStore(people, {}, names)
    const res = await handleInteraction(
      { type: InteractionType.Autocomplete, member: { user: { id: '111' } }, data: { name: 'display_all_times', options: [{ name: 'team', type: 3, value: 'mkw', focused: true }] } },
      store,
      SITE,
    )
    expect((res as { data: { choices: { value: string }[] } }).data.choices.map((c) => c.value)).toContain('team:10')
  })
})

describe('idioma de las respuestas', () => {
  it('siempre en inglés por defecto, aunque el Discord de quien escribe esté en español', async () => {
    const { store } = memoryStore()
    const help = await handleInteraction(command('help', []), store, SITE_DEFAULT)
    expect(help).toMatchObject({ data: { embeds: [{ title: 'MKW Hub commands' }] } })
    const noEvent = await handleInteraction(command('race', [opt('track', 'CC'), opt('positions', '1 2 3 4 5 6')]), store, SITE_DEFAULT)
    expect(noEvent).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining('There is no event in this channel') } })
    const bad = await handleInteraction(command('time', [opt('track', 'CC'), opt('time', 'x')]), store, SITE_DEFAULT)
    expect(bad).toMatchObject({ data: { content: expect.stringContaining('I can’t read the time') } })
  })
})

describe('/register', () => {
  const run = (user: string, options = SITE_DEFAULT, linked: Record<string, string> = { '111': 'profile-1' }) =>
    handleInteraction(command('register', [], user), memoryStore(linked, {}, { 'profile-1': 'Peckmat' }).store, options)

  it('si ya está conectado lo dice, con el nombre de su cuenta, y solo lo ve quien lo pide', async () => {
    const res = await run('111')
    expect(res).toMatchObject({
      data: {
        flags: EPHEMERAL,
        embeds: [{ title: 'Connect your MKW Hub account', description: expect.stringContaining('connected as **Peckmat**') }],
        components: [{ components: [{ style: 5, url: 'https://mkw-hub.vercel.app' }] }],
      },
    })
  })

  it('si no lo está, explica cómo unir Discord con la web y lleva un botón al sitio', async () => {
    const res = await run('999')
    expect(res).toMatchObject({
      data: { flags: EPHEMERAL, embeds: [{ description: expect.stringContaining('Sign in') }], components: [{ components: [{ style: 5, label: 'Open MKW Hub' }] }] },
    })
    expect((res as { data: { embeds: { description: string }[] } }).data.embeds[0].description).toContain('Discord')
  })

  it('los errores de «no estás conectado» remiten a /register', async () => {
    const { store } = memoryStore({})
    const res = await handleInteraction(command('event', [{ name: 'start', type: 1, options: [opt('kind', 'lounge')] }], '999'), store, SITE_DEFAULT)
    expect((res as { data: { content: string } }).data.content).toContain('/register')
  })
})
