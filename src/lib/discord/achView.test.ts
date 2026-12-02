import { describe, expect, it } from 'vitest'
import type { TimedResult } from '../form'
import { achChoices, achEmbed, achEntries, defaultEntry, findEntry } from './achView'

/** `n` carreras de eventos verificados de 12 carreras, todas con la posición dada */
function races(n: number, position: number): TimedResult[] {
  return Array.from({ length: n }, (_, i) => ({
    eventId: `e${Math.floor(i / 12)}`,
    kind: 'lounge' as const,
    trackId: `t${i % 12}`,
    position,
    raceNo: (i % 12) + 1,
    date: '2026-10-01T10:00:00Z',
    racers: 12,
    verified: true,
  }))
}

describe('/show_ach', () => {
  // 60 victorias: wins en plata (50 → 150), podios en bronce (50 de 300), top 6 en bronce, carreras en plata (50 → 250)
  const entries = achEntries(races(60, 1))
  const get = (k: string) => entries.find((e) => e.key === k)!

  it('calcula niveles y progreso como la web', () => {
    expect(get('wins').progress).toMatchObject({ count: 60, tier: 2, next: 150 })
    expect(get('podiums').progress).toMatchObject({ count: 60, tier: 1, next: 300 })
    expect(get('races').progress).toMatchObject({ count: 60, tier: 1, next: 250 })
  })

  it('por defecto: el de mayor nivel y, a igualdad, el más cercano al siguiente', () => {
    const pick = defaultEntry(entries)
    expect(pick.progress.tier).toBe(Math.max(...entries.filter((e) => !e.maxed).map((e) => e.progress.tier)))
    // entre los de nivel 2 gana el que lleva más camino hacia el siguiente
    const same = entries.filter((e) => e.progress.tier === pick.progress.tier)
    const frac = (e: (typeof entries)[number]) => (e.progress.count - (e.thresholds[e.progress.tier - 1] ?? 0)) / ((e.progress.next ?? 1) - (e.thresholds[e.progress.tier - 1] ?? 0))
    expect(frac(pick)).toBe(Math.max(...same.filter((e) => !e.maxed).map(frac)))
  })

  it('sin carreras no falla: todo en 0 y se elige alguno', () => {
    const none = achEntries([])
    expect(defaultEntry(none).progress.tier).toBe(0)
  })

  it('encuentra por id o por nombre, sin tildes, en inglés y en español', () => {
    expect(findEntry(entries, 'wins', 'en')?.key).toBe('wins')
    expect(findEntry(entries, 'Winner', 'en')?.key).toBe('wins')
    expect(findEntry(entries, 'redencion', 'es')?.key).toBe('redemption')
    expect(findEntry(entries, 'zzz', 'en')).toBeNull()
  })

  it('autocompletado en el idioma pedido', () => {
    expect(achChoices('es', 'redenc')).toEqual([{ name: 'Redención (logro)', value: 'redemption' }])
    expect(achChoices('en', 'explor')[0]).toEqual({ name: 'Explorer (badge)', value: 'explorer' })
  })

  it('el mensaje muestra nivel, barra de progreso y cuánto falta', () => {
    const embed = achEmbed('en', 'Peckmat', get('wins'), 'https://x.test')
    expect(embed.title).toBe('Winner · Peckmat')
    expect(embed.fields?.[0]).toMatchObject({ name: 'Level' })
    expect(embed.fields?.[1].value).toContain('60** / 150')
    expect(embed.fields?.[1].value).toContain('90** to go for Gold')
    expect(embed.fields?.[0].value).toContain('Silver')
    expect(embed.fields?.[0].value).toBe('⬜ **Silver**')
    expect(embed.fields?.[2].value).toContain('🟧 **Bronze** · 10 ✔')
    expect(embed.fields?.[2].value).toContain('⬛ Gold · 150')
    expect(embed.thumbnail?.url).toBe('https://x.test/api/table?kind=medal&g=star&t=2&m=metal')
  })
})
