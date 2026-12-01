import { describe, expect, it } from 'vitest'
import { LOUNGE_RANKS, rankOfMmr } from './loungeRanks'

describe('rangos del Lounge', () => {
  it('cada rango empieza en su umbral', () => {
    expect(rankOfMmr(0).name).toBe('Iron')
    expect(rankOfMmr(1999).name).toBe('Iron')
    expect(rankOfMmr(2000).name).toBe('Bronze')
    expect(rankOfMmr(7999).name).toBe('Gold')
    expect(rankOfMmr(8000).name).toBe('Platinum')
    expect(rankOfMmr(8002).name).toBe('Platinum')
    expect(rankOfMmr(15000).name).toBe('Grandmaster')
    expect(rankOfMmr(99999).name).toBe('Grandmaster')
  })

  it('un MMR negativo cuenta como el rango más bajo', () => {
    expect(rankOfMmr(-50).name).toBe('Iron')
  })

  it('están ordenados de menor a mayor y los colores son hexadecimales', () => {
    const mins = LOUNGE_RANKS.map((r) => r.min)
    expect(mins).toEqual([...mins].sort((a, b) => a - b))
    for (const r of LOUNGE_RANKS) expect(r.color).toMatch(/^#[0-9a-f]{6}$/)
    expect(rankOfMmr(4000).color).toBe('#cccccc')
    expect(rankOfMmr(2500).color).toBe('#b45f06')
  })
})
