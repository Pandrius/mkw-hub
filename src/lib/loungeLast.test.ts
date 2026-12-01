import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LoungeChange } from './lounge'
import { buildLastEvents, COMPACT_FROM, drawLastCard, hubPositions, type LastCardLabels, type LastSummary, type RawHubEvent } from './loungeLast'
import { renderCanvasPng, type FontReader } from './tableImageServer'
import { parseDesign } from './warDesign'

const FONTS = path.resolve(__dirname, '../../public/fonts')
const readFont: FontReader = async (file) => {
  const b = fs.readFileSync(path.join(FONTS, file))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

const change = (n: number, over: Partial<LoungeChange> = {}): LoungeChange => ({
  changeId: n,
  season: 3,
  time: new Date(Date.UTC(2026, 9, 1) + n * 3_600_000 * 6).toISOString(),
  newMmr: 6000 + n * 10,
  delta: n % 2 ? 12 : -9,
  reason: 'Table',
  score: 80 + (n % 20),
  partnerScores: [70, 64],
  partnerIds: [1, 2],
  partnerMmrs: [],
  partnerNames: [],
  rank: 1 + (n % 4),
  tier: n % 3 ? 'B' : 'SQ',
  numTeams: 4,
  numPlayers: 12,
  ...over,
})

describe('buildLastEvents', () => {
  it('saca las mesas del Lounge, las más recientes primero, sin hacer falta que estén apuntadas en la web', () => {
    const { events, total } = buildLastEvents([change(1), change(3), change(2)], new Map(), 10)
    expect(events.map((e) => e.changeId)).toEqual([3, 2, 1])
    expect(total).toBe(3)
    expect(events[0]).toMatchObject({ tier: 'SQ', delta: 12, newMmr: 6030, partnerScores: [70, 64], positions: null })
  })

  it('solo cuentan las mesas: los bonus y las penalizaciones no salen', () => {
    const { events, total } = buildLastEvents([change(1), change(2, { reason: 'Bonus' }), change(3, { reason: 'Strike' })], new Map(), 10)
    expect(events.map((e) => e.changeId)).toEqual([1])
    expect(total).toBe(1)
  })

  it('count no tiene tope: se enseñan todas las que pida, y como mucho las que haya', () => {
    const all = Array.from({ length: 250 }, (_, i) => change(i + 1))
    expect(buildLastEvents(all, new Map(), 100).events).toHaveLength(100)
    expect(buildLastEvents(all, new Map(), 1000)).toMatchObject({ total: 250, events: expect.any(Array) })
    expect(buildLastEvents(all, new Map(), 1000).events).toHaveLength(250)
    expect(buildLastEvents(all, new Map(), 0).events).toHaveLength(1)
  })

  it('añade las posiciones de cada carrera si el evento está apuntado y enlazado con la mesa', () => {
    const positions = new Map([[2, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]]])
    const { events } = buildLastEvents([change(1), change(2)], positions, 5)
    expect(events.find((e) => e.changeId === 2)?.positions).toHaveLength(12)
    expect(events.find((e) => e.changeId === 1)?.positions).toBeNull()
  })
})

describe('hubPositions', () => {
  const event = (changeId: number | null, positions: number[]): RawHubEvent => ({
    lounge_change_id: changeId,
    event_players: [{ id: 7, profile_id: 'p' }],
    event_races: positions.map((position, i) => ({ race_no: i + 1, race_results: [{ player_id: 7, position }, { player_id: 8, position: 12 }] })),
  })

  it('recoge la posición del jugador en cada carrera por la mesa enlazada', () => {
    const map = hubPositions([event(10, [3, 5, 1])])
    expect(map.get(10)?.slice(0, 4)).toEqual([3, 5, 1, null])
    expect(map.get(10)).toHaveLength(12)
  })

  it('ignora los eventos que no están enlazados con una mesa', () => {
    expect(hubPositions([event(null, [1, 2])]).size).toBe(0)
  })
})

describe('tarjeta de las últimas mesas', () => {
  const labels: LastCardLabels = { title: 'Last events', subtitle: 'Lounge tables', shown: '', date: 'Date', tier: 'Tier', score: 'Score', place: 'Place', change: 'MMR ±', mmr: 'MMR', races: 'Races', partners: 'Partners' }
  const render = async (n: number, preset = 'official') => {
    const { events, total } = buildLastEvents(
      Array.from({ length: n }, (_, i) => change(i + 1)),
      new Map([[n, [3, 5, 8, 9, 12, 1, 2, 4, 6, 7, 10, 11]]]),
      n,
    )
    const summary: LastSummary = { name: 'ηβ Peckmat', mmr: 8002, total, events }
    const png = await renderCanvasPng(readFont, () => drawLastCard(summary, labels, parseDesign({ preset, colors: {}, photo: null })))
    return { png: png!, width: png!.readUInt32BE(16), height: png!.readUInt32BE(20) }
  }

  it.each(['official', 'asphalt'])('dibuja un PNG de 2400 px de ancho con el diseño %s', async (preset) => {
    const { png, width } = await render(6, preset)
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(width).toBe(2400)
  }, 30_000)

  it('con muchas mesas pasa a filas compactas y la imagen no pasa de 8000 px de alto', async () => {
    expect(COMPACT_FROM).toBeLessThan(100)
    for (const n of [100, 300]) {
      const { height } = await render(n)
      expect(height, `${n} mesas`).toBeLessThanOrEqual(8000)
    }
    // 100 mesas se leen bien: sigue a buena resolución (más de 1500 px de ancho)
    expect((await render(100)).width).toBeGreaterThan(1500)
  }, 60_000)
})
