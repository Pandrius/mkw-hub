import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildLastEvents, drawLastCard, type LastCardLabels, type LastSummary, type LoungeTableInfo, type RawLastEvent } from './loungeLast'
import { renderCanvasPng, type FontReader } from './tableImageServer'
import { parseDesign } from './warDesign'

const FONTS = path.resolve(__dirname, '../../public/fonts')
const readFont: FontReader = async (file) => {
  const b = fs.readFileSync(path.join(FONTS, file))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** Evento de Lounge del jugador (event_players.id = 7) con las posiciones indicadas, una por carrera */
const event = (id: string, createdAt: string, positions: number[], over: Partial<RawLastEvent> = {}): RawLastEvent => ({
  id,
  kind: 'lounge',
  created_at: createdAt,
  played_on: null,
  lounge_change_id: null,
  lounge_tier: null,
  event_players: [{ id: 7, profile_id: 'p' }],
  event_races: positions.map((position, i) => ({ race_no: i + 1, is_section: false, race_results: [{ player_id: 7, position }, { player_id: 8, position: 12 }] })),
  ...over,
})

const tables = new Map<number, LoungeTableInfo>([[100, { delta: 15, newMmr: 8002, rank: 2, tier: 'SQ' }]])
const ALL_FIRST = Array.from({ length: 12 }, () => 1)

describe('buildLastEvents', () => {
  it('solo cuenta los eventos de Lounge verificados, los más recientes primero', () => {
    const rows = [
      event('old', '2026-10-01T20:00:00Z', ALL_FIRST, { lounge_change_id: 100 }),
      event('unverified', '2026-11-05T20:00:00Z', ALL_FIRST),
      event('new', '2026-11-01T20:00:00Z', ALL_FIRST, { lounge_change_id: 100 }),
      event('war', '2026-11-09T20:00:00Z', ALL_FIRST, { kind: 'war', lounge_table_id: 5 }),
    ]
    const { events, total } = buildLastEvents(rows, tables, 10)
    expect(events.map((e) => e.eventId)).toEqual(['new', 'old'])
    expect(total).toBe(2)
  })

  it('suma los puntos, guarda la posición de cada carrera y enlaza la mesa oficial', () => {
    const positions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    const { events } = buildLastEvents([event('e', '2026-11-01T20:00:00Z', positions, { lounge_change_id: 100 })], tables, 5)
    expect(events[0].positions).toEqual(positions)
    // 15+12+10+9+8+7+6+5+4+3+2+1
    expect(events[0].score).toBe(82)
    expect(events[0].table).toEqual({ delta: 15, newMmr: 8002, rank: 2, tier: 'SQ' })
    expect(events[0].tier).toBe('SQ')
  })

  it('un evento avalado por un perfil de confianza cuenta aunque no tenga mesa del Lounge', () => {
    const { events, total } = buildLastEvents([event('t', '2026-11-01T20:00:00Z', ALL_FIRST, { trusted: true, lounge_tier: 'B' })], tables, 5)
    expect(total).toBe(1)
    expect(events[0].table).toBeNull()
    expect(events[0].tier).toBe('B')
  })

  it('count limita los eventos mostrados pero total cuenta todos', () => {
    const rows = ['a', 'b', 'c'].map((id, i) => event(id, `2026-11-0${i + 1}T20:00:00Z`, ALL_FIRST, { trusted: true }))
    const { events, total } = buildLastEvents(rows, tables, 2)
    expect(events.map((e) => e.eventId)).toEqual(['c', 'b'])
    expect(total).toBe(3)
  })

  it('una carrera sin resultado del jugador queda en null', () => {
    const row = event('e', '2026-11-01T20:00:00Z', [3], { trusted: true })
    row.event_races.push({ race_no: 2, is_section: false, race_results: [{ player_id: 8, position: 4 }] })
    const { events } = buildLastEvents([row], tables, 5)
    expect(events[0].positions.slice(0, 3)).toEqual([3, null, null])
  })
})

describe('tarjeta de los últimos eventos', () => {
  const labels: LastCardLabels = { title: 'Last events', verified: 'Verified Lounge', shown: '2 of 2', date: 'Date', tier: 'Tier', score: 'Score', place: 'Place', change: 'MMR ±', mmr: 'MMR', races: 'Races' }

  it.each(['official', 'asphalt'])('dibuja un PNG de 2400 px de ancho con el diseño %s', async (preset) => {
    const rows = [event('a', '2026-11-02T20:00:00Z', ALL_FIRST, { lounge_change_id: 100 }), event('b', '2026-11-01T20:00:00Z', [3, 5, 8, 9, 12, 1, 2, 4, 6, 7, 10, 11], { trusted: true })]
    const { events, total } = buildLastEvents(rows, tables, 5)
    const summary: LastSummary = { name: 'ηβ Peckmat', mmr: 8002, total, events }
    const png = await renderCanvasPng(readFont, () => drawLastCard(summary, labels, parseDesign({ preset, colors: {}, photo: null })))
    expect([...png!.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(png!.readUInt32BE(16)).toBe(2400)
  }, 30_000)
})
