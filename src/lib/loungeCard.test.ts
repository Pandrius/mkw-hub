import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LoungeChange } from './lounge'
import { drawLoungeCard, loungeStatsFor, seasonScope, type LoungeCardLabels, type LoungeSummary } from './loungeCard'
import { renderCanvasPng, type FontReader } from './tableImageServer'
import { parseDesign } from './warDesign'

const FONTS = path.resolve(__dirname, '../../public/fonts')
const readFont: FontReader = async (file) => {
  const b = fs.readFileSync(path.join(FONTS, file))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

const labels: LoungeCardLabels = {
  title: 'Lounge', season: 'Season 3', rank: 'Rank', mmr: 'MMR', tables: 'Tables', net: 'Net MMR', lastTen: 'Last 10', history: 'MMR history', averages: 'Averages',
  all: 'All', noSq: 'No SQ', rankCol: 'Avg rank', peak: 'Peak MMR', bestScore: 'Best / worst', bestGain: 'Biggest gain', worstLoss: 'Biggest loss', avgRank: 'Average rank',
  max: 'max', wins: 'wins', streak: 'Streak',
}

const change = (n: number, over: Partial<LoungeChange> = {}): LoungeChange => ({
  changeId: n,
  season: 3,
  time: `2026-10-${String(n + 1).padStart(2, '0')}T20:00:00Z`,
  newMmr: 5000 + n * 10 * (n % 2 ? 1 : -1),
  delta: n % 2 ? 10 : -10,
  reason: 'Table',
  score: 80 + n,
  partnerScores: [70],
  partnerIds: [900 + n],
  partnerMmrs: [4900],
  partnerNames: ['Partner'],
  rank: 2,
  tier: n % 3 === 0 ? 'SQ' : 'B',
  numTeams: 6,
  numPlayers: 12,
  ...over,
})

const summary = (changes: LoungeChange[]): LoungeSummary => ({ name: 'ηβ Peckmat', season: 3, mmr: 5000, maxMmr: 5100, overallRank: 12, totalPlayers: 900, rankName: 'Gold', changes })

describe('tarjeta del Lounge', () => {
  it('el periodo por defecto es la temporada actual, 0 son todas y N esa temporada', () => {
    const s = summary([change(1), change(2, { season: 2 })])
    expect(seasonScope(s, undefined)).toBe(3)
    expect(seasonScope(s, 0)).toBeNull()
    expect(seasonScope(s, 2)).toBe(2)
    expect(loungeStatsFor(s, undefined).stats?.tables).toBe(1)
    expect(loungeStatsFor(s, 0).stats?.tables).toBe(2)
    expect(loungeStatsFor(s, 1).stats).toBeNull()
  })

  it('con `last` solo cuenta las últimas N mesas, de todas las temporadas', () => {
    const s = summary([change(1, { season: 2 }), change(2), change(3), change(4)])
    expect(loungeStatsFor(s, undefined, 2).stats?.tables).toBe(2)
    expect(loungeStatsFor(s, undefined, 2).changes.map((c) => c.changeId).sort()).toEqual([3, 4])
    expect(loungeStatsFor(s, undefined, 100).stats?.tables).toBe(4)
  })

  it.each(['official', 'asphalt'])('dibuja un PNG de 2400 px de ancho con el diseño %s', async (preset) => {
    const s = summary(Array.from({ length: 12 }, (_, i) => change(i + 1)))
    const png = await renderCanvasPng(readFont, () => drawLoungeCard(s, undefined, labels, parseDesign({ preset, colors: {}, photo: null })))
    expect(png).not.toBeNull()
    expect([...png!.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(png!.readUInt32BE(16)).toBe(2400)
  }, 30_000)

  it('sin mesas en el periodo no hay imagen', async () => {
    const png = await renderCanvasPng(readFont, () => drawLoungeCard(summary([change(1)]), 1, labels, parseDesign({ preset: 'official', colors: {}, photo: null })))
    expect(png).toBeNull()
  })
})
