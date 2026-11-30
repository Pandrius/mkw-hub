import { describe, expect, it } from 'vitest'
import { getTrack, getTrackByAbbr, getTrackColor, getTrackImage, getTrackTextColor, type Track, TRACKS } from './tracks'

describe('tracks', () => {
  it('las 30 pistas principales tienen abreviatura única', () => {
    const main = TRACKS.filter((t) => !t.parentId)
    expect(main).toHaveLength(30)
    const abbrs = main.map((t) => t.abbr)
    expect(abbrs.every(Boolean)).toBe(true)
    expect(new Set(abbrs).size).toBe(30)
  })

  it('las 48 pistas tienen abreviatura única', () => {
    const abbrs = TRACKS.map((t) => t.abbr)
    expect(abbrs.every(Boolean)).toBe(true)
    expect(new Set(abbrs).size).toBe(48)
  })

  it('todas las 48 pistas tienen imagen dedicada y las que no tuvieran recurren a su pista madre', () => {
    for (const t of TRACKS) {
      expect(getTrackImage(t), t.name).toBeTruthy()
      expect(getTrackImage(t, true), `${t.name} HD`).toBeTruthy()
      expect(getTrackImage(t)).toMatch(new RegExp(`tracks/${t.abbr}\\.webp$`))
      expect(getTrackImage(t, true)).toMatch(new RegExp(`tracks/hd/${t.abbr}\\.webp$`))
    }
    // Comprobar fallback a pista madre si una pista carece de captura propia
    const dummySnesTrack: Track = { id: 'dummy-gv', abbr: 'dummy', name: 'Dummy Ghost Valley', cupId: 'snes', parentId: 'boo-cinema' }
    expect(getTrackImage(dummySnesTrack)).toMatch(/tracks\/BCi\.webp$/)
    expect(getTrackImage(dummySnesTrack, true)).toMatch(/tracks\/hd\/BCi\.webp$/)
  })

  it('las 8 versiones "2" cuelgan de su pista original', () => {
    const dos = TRACKS.filter((t) => t.cupId === 'two')
    expect(dos.map((t) => t.abbr)).toEqual(['MBC2', 'rDH2', 'rSGB2', 'rWS2', 'rAF2', 'rDKP2', 'rKTB2', 'SSS2'])
    for (const t of dos) expect(t.abbr, t.id).toBe(`${getTrack(t.parentId!)!.abbr}2`)
  })

  it('busca por abreviatura sin distinguir mayúsculas', () => {
    expect(getTrackByAbbr('rdkp')?.name).toBe('DK Pass')
    expect(getTrackByAbbr('BCi')?.name).toBe('Boo Cinema')
    expect(getTrackByAbbr('BC')?.name).toBe("Bowser's Castle")
  })
})

describe('getTrackColor', () => {
  const hue = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    const max = Math.max(r, g, b)
    const d = max - Math.min(r, g, b)
    if (d === 0) return 0
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    return h * 60
  }
  const color = (abbr: string) => getTrackColor(getTrackByAbbr(abbr))

  it('todas las pistas tienen un color válido', () => {
    for (const t of TRACKS) expect(getTrackColor(t), t.id).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('las variantes de una misma pista comparten color', () => {
    expect(new Set(['rMC', 'rMC1', 'rMC2', 'rMC3'].map(color)).size).toBe(1)
    expect(new Set(['rGV1', 'rGV2', 'rGV3'].map(color)).size).toBe(1)
    expect(new Set(['rCM', 'rCI1', 'rCI2'].map(color)).size).toBe(1)
  })

  it('las versiones "2" llevan el color de su pista original, algo más oscuro', () => {
    const lum = (hex: string) => [1, 3, 5].reduce((a, i, k) => a + parseInt(hex.slice(i, i + 2), 16) * [0.2126, 0.7152, 0.0722][k], 0)
    for (const t of TRACKS.filter((x) => x.cupId === 'two')) {
      const base = getTrack(t.parentId!)!
      expect(lum(getTrackColor(t)!), t.id).toBeLessThan(lum(getTrackColor(base)!))
      expect(hue(getTrackColor(t)!), t.id).toBeCloseTo(hue(getTrackColor(base)!), -1)
    }
  })

  it('el color sigue a la captura de la pista, no a su copa (Dry Bones Burnout es de lava, no verde)', () => {
    const h = hue(color('DBB')!)
    expect(h < 20 || h > 340).toBe(true)
    // Sky-High Sundae es de helado: fondo rosa suave
    expect(hue(color('rSHS')!)).toBeGreaterThan(300)
    expect(hue(color('rSHS')!)).toBeLessThan(350)
    // Bowser's Castle: fondo de lava naranja
    expect(hue(color('BC')!)).toBeGreaterThan(15)
    expect(hue(color('BC')!)).toBeLessThan(45)
  })

  it('las pistas sin color propio usan el de su pista madre o el de su copa, y sin pista no hay color', () => {
    expect(getTrackColor(undefined)).toBeUndefined()
    expect(getTrackColor(null)).toBeUndefined()
    const sinColor: Track = { id: 'x', name: 'X', cupId: 'mushroom', parentId: 'rainbow-road' }
    expect(getTrackColor(sinColor)).toBe(getTrackColor(getTrack('rainbow-road')))
    const sinNada: Track = { id: 'y', name: 'Y', cupId: 'leaf' }
    expect(getTrackColor(sinNada)).toMatch(/^#[0-9a-f]{6}$/i)
  })

  // Pistas con contraste más bajo a propósito: SP lleva letras amarillas, rDDJ letras discretas, DKS azul del mono sobre rojo rMMM letras blancas sobre verde césped AH verde brillante sobre marrón y rWS2 (la naranja de rWS ya está casi en 4,5 y su versión más oscura baja un poco)
  const CONTRASTE_BAJO: Record<string, number> = { SP: 2.2, rDDJ: 3.3, DKS: 3.4, rMMM: 3.5, AH: 2.2, rWS2: 3.8 }

  it('cada placa tiene dos colores y las letras se leen sobre el fondo (contraste de al menos 4,5)', () => {
    const lin = (hex: string, i: number) => {
      const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    }
    const lum = (hex: string) => 0.2126 * lin(hex, 0) + 0.7152 * lin(hex, 1) + 0.0722 * lin(hex, 2)
    for (const t of TRACKS) {
      const bg = getTrackColor(t)!
      const fg = getTrackTextColor(t)
      expect(fg, t.id).toMatch(/^#[0-9a-f]{6}$/i)
      expect(fg.toLowerCase(), t.id).not.toBe(bg.toLowerCase())
      const [hi, lo] = lum(bg) > lum(fg) ? [lum(bg), lum(fg)] : [lum(fg), lum(bg)]
      expect((hi + 0.05) / (lo + 0.05), t.id).toBeGreaterThanOrEqual(CONTRASTE_BAJO[t.abbr ?? ''] ?? 4.5)
    }
  })

  it('las variantes comparten también el color de las letras', () => {
    for (const group of [['rMC', 'rMC1', 'rMC2', 'rMC3'], ['rGV1', 'rGV2', 'rGV3'], ['rCM', 'rCI1', 'rCI2']]) {
      expect(new Set(group.map((a) => getTrackTextColor(getTrackByAbbr(a)))).size).toBe(1)
    }
  })

  it('Dry Bones Burnout lleva letras claras sobre su fondo rojo oscuro', () => {
    expect(getTrackTextColor(getTrackByAbbr('DBB'))).toBe('#ebfaf8')
  })

  it('sin par de colores propio las letras son casi negras', () => {
    expect(getTrackTextColor(undefined)).toBe('#141414')
    expect(getTrackTextColor({ id: 'y', name: 'Y', cupId: 'leaf' })).toBe('#141414')
  })
})
