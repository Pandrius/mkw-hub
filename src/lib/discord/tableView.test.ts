import { describe, expect, it } from 'vitest'
import { isParseError } from './parse'
import { MAX_TABLE_PLAYERS, parseTablePlayers, tableEmbed } from './tableView'

describe('parseTablePlayers', () => {
  it('lee «nombre puntos» con espacio, «=» o «:» y sumas', () => {
    expect(parseTablePlayers('Peckmat 85, Bob = 70; Carl: 66\nDan 15+12+10, Eve 15 + 12')).toEqual([
      { name: 'Peckmat', points: '85' },
      { name: 'Bob', points: '70' },
      { name: 'Carl', points: '66' },
      { name: 'Dan', points: '15+12+10' },
      { name: 'Eve', points: '15+12' },
    ])
  })

  it('admite nombres con espacios o cifras, penalties y decimales', () => {
    // Los decimales van con punto: la coma separa jugadores
    expect(parseTablePlayers('Bob Smith 85, R2 70, Neg -5, Dec 7.5')).toEqual([
      { name: 'Bob Smith', points: '85' },
      { name: 'R2', points: '70' },
      { name: 'Neg', points: '-5' },
      { name: 'Dec', points: '7.5' },
    ])
  })

  it('una entrada sin puntos o sin nombre da error con la entrada', () => {
    expect(parseTablePlayers('Peckmat 85, Bob')).toEqual({ error: 'tableBadEntry', vars: { entry: 'Bob' } })
    expect(parseTablePlayers('85')).toEqual({ error: 'tableBadEntry', vars: { entry: '85' } })
  })

  it('vacío da lista vacía y más de 12 jugadores da error', () => {
    expect(parseTablePlayers('')).toEqual([])
    expect(parseTablePlayers(undefined)).toEqual([])
    const many = Array.from({ length: MAX_TABLE_PLAYERS + 1 }, (_, i) => `P${i} 10`).join(', ')
    expect(parseTablePlayers(many)).toEqual({ error: 'tableTooMany', vars: { n: MAX_TABLE_PLAYERS } })
  })
})

describe('tableEmbed', () => {
  const team = (tag: string, name: string, logoUrl: string | null, players: [string, string][]) => ({
    tag,
    name,
    logoUrl,
    players: players.map(([n, p]) => ({ name: n, points: p })),
  })

  it('suma los puntos, ordena y enlaza imagen y editor con el mismo código', () => {
    const e = tableEmbed(
      { title: '', home: team('NEB', 'Nebulosa', 'https://www.mkcentral.com/l.png', [['A', '10'], ['B', '30']]), away: team('RKL', '', null, [['C', '25']]) },
      'es',
      'https://x.test',
    )
    expect(isParseError(e)).toBe(false)
    if (isParseError(e)) return
    expect(e.title).toBe('NEB vs RKL')
    expect(e.description).toContain('**NEB** 40 – 25 **RKL**  (+15)')
    const image = new URL(e.image!.url)
    const d = image.searchParams.get('d')
    expect(image.pathname).toBe('/api/table')
    expect(d).toBeTruthy()
    // Diseño oficial por defecto y el logo de MKC pasa a la imagen; el enlace al editor usa el mismo código
    expect(image.searchParams.get('design')).toBe('official')
    expect(image.searchParams.get('lh')).toBe('https://www.mkcentral.com/l.png')
    expect(image.searchParams.get('la')).toBeNull()
    expect(e.url).toBe(`https://x.test/t?d=${d}`)
    expect(e.author).toEqual({ name: 'NEB · Nebulosa' })
    expect(e.footer).toEqual({ text: 'RKL' })
  })

  it('no usa logos que no sean de MKC', () => {
    const e = tableEmbed({ title: 'T', home: team('A', '', 'https://evil.test/l.png', [['x', '1']]), away: team('B', '', null, []) }, 'en', 'https://x.test')
    if (isParseError(e)) throw new Error('unexpected')
    expect(e.title).toBe('T')
    expect(e.author).toEqual({ name: 'A' })
    // Un logo que no es de MKC no viaja en la URL
    expect(new URL(e.image!.url).searchParams.get('lh')).toBeNull()
  })
})
