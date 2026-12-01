import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildTable, newPlayerId, type FreeWar } from './freeTable'
import { fetchLogo, renderTablePng, TABLE_FONTS, type FontReader } from './tableImageServer'
import { parseDesign } from './warDesign'

const FONTS = path.resolve(__dirname, '../../public/fonts')
const readFont: FontReader = async (file) => {
  const b = fs.readFileSync(path.join(FONTS, file))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

const p = (name: string, points: string) => ({ id: newPlayerId(), name, points })
const war: FreeWar = {
  title: '',
  home: { tag: 'ηβ', name: 'Nebulosa', players: [p('Peckmat', '98'), p('Polimar', '85')] },
  away: { tag: 'RKL', name: 'Rozando la Katástrofe Lobos', players: [p('Alpha', '90')] },
}
const labels = { player: 'Jugador', points: 'Puntos', war: 'WAR', place: (n: number) => `${n}º` }

describe('imagen de la tabla en el servidor', () => {
  it('todas las tipografías que se registran existen en public/fonts', () => {
    for (const { file } of TABLE_FONTS) expect(fs.existsSync(path.join(FONTS, file)), file).toBe(true)
  })

  it.each(['official', 'versus', 'arcade'])('dibuja un PNG de 2400 px de ancho con el diseño %s', async (preset) => {
    const png = await renderTablePng({
      data: buildTable(war),
      design: parseDesign({ preset, colors: {}, photo: null }),
      labels,
      logoUrls: {},
      readFont,
    })
    // Cabecera PNG y ancho (2 × 1200) en el chunk IHDR
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(png.readUInt32BE(16)).toBe(2400)
    expect(png.readUInt32BE(20)).toBeGreaterThan(1000)
  }, 30_000)

  it('un logo que no es de MKC no se descarga', async () => {
    expect(await fetchLogo('https://evil.test/logo.png')).toBeNull()
    expect(await fetchLogo(null)).toBeNull()
  })
})
