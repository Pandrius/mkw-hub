import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { xAxisTicks } from './cardDraw'
import type { LoungeChange } from './lounge'
import { avgPlaceOf, buildLastEvents, drawLastCard, modeOf, type LastCardLabels, type LastSummary } from './loungeLast'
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
    const { events, total } = buildLastEvents([change(1), change(3), change(2)], 10)
    expect(events.map((e) => e.changeId)).toEqual([3, 2, 1])
    expect(total).toBe(3)
    expect(events[0]).toMatchObject({ tier: 'SQ', delta: 12, newMmr: 6030 })
  })

  it('calcula la media de las puntuaciones de los compañeros (null si no hay equipo)', () => {
    const { events } = buildLastEvents([change(1, { partnerScores: [80, 91, 69] }), change(2, { partnerScores: [] })], 10)
    expect(events.find((e) => e.changeId === 1)?.partnerAvg).toBe(80)
    expect(events.find((e) => e.changeId === 2)?.partnerAvg).toBeNull()
    expect(buildLastEvents([change(3, { partnerScores: [70, 65] })], 1).events[0].partnerAvg).toBe(67.5)
  })

  it('solo cuentan las mesas: los bonus y las penalizaciones no salen', () => {
    const { events, total } = buildLastEvents([change(1), change(2, { reason: 'Bonus' }), change(3, { reason: 'Strike' })], 10)
    expect(events.map((e) => e.changeId)).toEqual([1])
    expect(total).toBe(1)
  })

  it('count no tiene tope: se enseñan todas las que pida, y como mucho las que haya', () => {
    const all = Array.from({ length: 250 }, (_, i) => change(i + 1))
    expect(buildLastEvents(all, 100).events).toHaveLength(100)
    expect(buildLastEvents(all, 1000)).toMatchObject({ total: 250 })
    expect(buildLastEvents(all, 1000).events).toHaveLength(250)
    expect(buildLastEvents(all, 0).events).toHaveLength(1)
  })
})

describe('modo de juego', () => {
  it('traduce el número de equipos de una mesa de 12 jugadores', () => {
    expect([12, 6, 4, 3, 2].map(modeOf)).toEqual(['FFA', '2v2', '3v3', '4v4', '6v6'])
    expect(modeOf(5)).toBeNull()
    expect(modeOf(null)).toBeNull()
  })

  it('cada evento lleva su puesto individual (como FFA) y el récord de MMR', () => {
    const out = buildLastEvents([change(1, { place: 3, newMmr: 9000 }), change(2, { place: 7 }), change(3)], 10)
    expect(out.events.map((e) => e.place).sort()).toEqual([3, 7, null].sort())
    expect(out.peak).toBeGreaterThanOrEqual(9000)
    expect(avgPlaceOf(out.events)).toBe(5)
  })

  it('cada evento lleva su modo', () => {
    const { events } = buildLastEvents([change(1, { numTeams: 12 }), change(2, { numTeams: 2 }), change(3, { numTeams: null })], 10)
    expect(events.map((e) => e.mode)).toEqual([null, '6v6', 'FFA'])
  })
})

describe('eje X de la gráfica', () => {
  it('con pocos puntos rotula todos; con muchos, el 1, el último y los redondos entre medias', () => {
    expect(xAxisTicks(5, 1)).toEqual([1, 2, 3, 4, 5])
    expect(xAxisTicks(20, 1)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect(xAxisTicks(100, 4)).toEqual([1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100])
  })

  it('saca más rótulos que antes (más de 10 en 100 y 320 eventos)', () => {
    expect(xAxisTicks(100, 4).length).toBeGreaterThan(10)
    expect(xAxisTicks(320, 13).length).toBeGreaterThan(10)
  })

  it('no deja dos rótulos pegados y el último siempre aparece', () => {
    for (const n of [2, 7, 13, 48, 99, 100, 320]) {
      const ticks = xAxisTicks(n, 6)
      expect(ticks[0]).toBe(1)
      expect(ticks[ticks.length - 1]).toBe(n)
      for (let i = 1; i < ticks.length; i++) expect(ticks[i] - ticks[i - 1], `n=${n}`).toBeGreaterThanOrEqual(1)
    }
    // Con huecos mínimos grandes, el último aparece aunque el anterior tenga que ceder
    expect(xAxisTicks(95, 20).at(-1)).toBe(95)
  })
})

describe('tarjeta de las últimas mesas', () => {
  const labels: LastCardLabels = {
    title: 'Last events', subtitle: 'Lounge tables', shown: '', history: 'MMR over the last events', recent: 'Last 5 events',
    date: 'Date', tier: 'Tier', mode: 'Mode', score: 'Score', place: 'Place', change: 'MMR ±', mmr: 'MMR', partnersAvg: 'P.avg',
    peak: 'Peak MMR', avgRank: 'Avg rank', net: 'MMR ±',
  }
  const render = async (n: number, preset = 'official') => {
    const { events, total, peak } = buildLastEvents(Array.from({ length: n }, (_, i) => change(i + 1)), n)
    const summary: LastSummary = { name: 'ηβ Peckmat', mmr: 8002, peak, total, events }
    const png = await renderCanvasPng(readFont, () => drawLastCard(summary, labels, parseDesign({ preset, colors: {}, photo: null })))
    return { png: png!, width: png!.readUInt32BE(16), height: png!.readUInt32BE(20) }
  }

  it.each(['official', 'asphalt'])('dibuja un PNG de 2400 px de ancho con el diseño %s', async (preset) => {
    const { png, width } = await render(20, preset)
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(width).toBe(2400)
  }, 30_000)

  it('el alto no depende de cuántos eventos se pidan: siempre gráfica y los 5 últimos', async () => {
    const small = await render(6)
    const huge = await render(320)
    expect(huge.height).toBe(small.height)
  }, 60_000)

  it('con un solo evento no hay gráfica (solo la tabla) y es más baja', async () => {
    const one = await render(1)
    const many = await render(6)
    expect(one.height).toBeLessThan(many.height)
  }, 30_000)
})
