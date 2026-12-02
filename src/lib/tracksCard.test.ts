import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TRACKS } from '../data/tracks'
import type { TimedResult } from './form'
import { computePlayerAnalytics } from './playerAnalytics'
import { renderCanvasPng, type FontReader } from './tableImageServer'
import { asTracksShow, drawTracksCard, pickKeyTracks, type TracksCardLabels } from './tracksCard'
import { parseDesign } from './warDesign'

const FONTS = path.resolve(__dirname, '../../public/fonts')
const readFont: FontReader = async (file) => {
  const b = fs.readFileSync(path.join(FONTS, file))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

const labels: TracksCardLabels = {
  title: 'Track stats', scope: 'All events', perWar: 'Pts / war', avgPos: 'Avg position', top6: 'Top 6', consistency: 'Consistency',
  strongest: 'Strongest tracks', weakest: 'Weakest tracks', noKeyTracks: 'Not enough races yet', races: 'races', events: 'events', median: 'median',
  win: 'wins', podium: 'podium', ptsRace: 'pts/race', vsAvg: 'vs your avg',
}

/** 12 pistas con 3 carreras cada una: las pares salen bien (puestos 1-3) y las impares mal (10-12) */
const timeline = (): TimedResult[] => {
  const tracks = TRACKS.filter((t) => t.abbr).slice(0, 12)
  return tracks.flatMap((t, i) =>
    [0, 1, 2].map((n): TimedResult => ({
      eventId: `e${n}`,
      kind: 'war',
      trackId: t.id,
      position: i % 2 === 0 ? 1 + n : 10 + n,
      raceNo: i + 1,
      date: `2026-10-0${n + 1}T20:00:00Z`,
      racers: 12,
      verified: true,
    })),
  )
}

describe('pickKeyTracks', () => {
  const a = computePlayerAnalytics(timeline(), 'all')!

  it('las mejores por encima de su nivel y las peores por debajo, tantas como se pidan', () => {
    const four = pickKeyTracks(a.tracks, 4)
    expect(four.strongest).toHaveLength(4)
    expect(four.weakest).toHaveLength(4)
    expect(four.strongest.every((t) => t.rating > 0)).toBe(true)
    expect(four.weakest.every((t) => t.rating < 0)).toBe(true)
    const two = pickKeyTracks(a.tracks, 2)
    expect(two.strongest.map((t) => t.trackId)).toEqual(four.strongest.slice(0, 2).map((t) => t.trackId))
    expect(pickKeyTracks(a.tracks, 100).strongest.length).toBeLessThanOrEqual(15)
  })

  it('las mejores van de mejor a peor y las peores de peor a menos mala', () => {
    const { strongest, weakest } = pickKeyTracks(a.tracks, 6)
    expect(strongest.map((t) => t.rating)).toEqual([...strongest.map((t) => t.rating)].sort((x, y) => y - x))
    expect(weakest.map((t) => t.rating)).toEqual([...weakest.map((t) => t.rating)].sort((x, y) => x - y))
  })

  it('las pistas con una sola carrera no cuentan', () => {
    const one = computePlayerAnalytics(timeline().filter((_r, i) => i % 3 === 0), 'all')!
    expect(pickKeyTracks(one.tracks, 4)).toEqual({ strongest: [], weakest: [] })
  })

  it('show: cualquier valor raro es "both"', () => {
    expect(['best', 'worst', 'both', 'x', undefined, 3].map(asTracksShow)).toEqual(['best', 'worst', 'both', 'both', 'both', 'both'])
  })
})

describe('tarjeta de pistas', () => {
  const a = computePlayerAnalytics(timeline(), 'all')!
  const render = async (count: number, show: 'both' | 'best' | 'worst', preset = 'official') => {
    const png = await renderCanvasPng(readFont, () => drawTracksCard(a, labels, parseDesign({ preset, colors: {}, photo: null }), { name: 'ηβ Peckmat', count, show }))
    return { png: png!, width: png!.readUInt32BE(16), height: png!.readUInt32BE(20) }
  }

  it.each(['official', 'asphalt'])('dibuja un PNG de 2400 px de ancho con el diseño %s', async (preset) => {
    const { png, width } = await render(4, 'both', preset)
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(width).toBe(2400)
  }, 30_000)

  it('el alto crece con las pistas que se piden y vale para mejores, peores o las dos', async () => {
    const four = await render(4, 'both')
    const two = await render(2, 'both')
    expect(four.height).toBeGreaterThan(two.height)
    expect((await render(4, 'best')).width).toBe(2400)
    expect((await render(4, 'worst')).width).toBe(2400)
  }, 60_000)
})
