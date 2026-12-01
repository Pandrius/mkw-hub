import { describe, expect, it } from 'vitest'
import {
  findLineupSlot,
  findTrack,
  inGameName,
  lineupPlayers,
  nextRaceNo,
  parseLoungePosition,
  parsePlayerList,
  parseWarPositions,
  positionChoices,
  trackChoices,
} from './parse'

const lineup = ['tortelini', 'Bob', 'Carl', 'Dan', 'Eve', 'Fay'].map((name, i) => ({ id: i + 1, name }))
const all = [...lineup, { id: 7, name: 'Gus' }]

describe('parsePlayerList', () => {
  it('separa por comas, punto y coma o saltos de línea y conserva los alias', () => {
    expect(parsePlayerList(' Peckmat = tortelini, Bob;Carl\nDan ,, ')).toEqual(['Peckmat = tortelini', 'Bob', 'Carl', 'Dan'])
    expect(parsePlayerList(undefined)).toEqual([])
  })

  it('inGameName toma la parte tras "="', () => {
    expect(inGameName('Peckmat = tortelini')).toBe('tortelini')
    expect(inGameName('Bob')).toBe('Bob')
  })
})

describe('parseWarPositions', () => {
  it('solo con posiciones, en orden de alineación (x = ausente, también con comas)', () => {
    expect(parseWarPositions('1 3 5 7 9 11', lineup, all)).toEqual({
      missingHome: 0,
      results: [1, 3, 5, 7, 9, 11].map((position, i) => ({ player_id: i + 1, position })),
    })
    expect(parseWarPositions('1,2, x, 4 6 8', lineup, all)).toMatchObject({ missingHome: 1, results: [{ player_id: 1 }, { player_id: 2 }, { player_id: 4 }, { player_id: 5 }, { player_id: 6 }] })
    expect(parseWarPositions('1 2 3', lineup, all)).toMatchObject({ error: 'posCount' })
    expect(parseWarPositions('1 x x x 5 6', lineup, all)).toEqual({ error: 'posMissing' })
    expect(parseWarPositions('1 1 3 4 5 6', lineup, all)).toMatchObject({ error: 'posRepeated' })
  })

  it('lee "nombre número nombre número"', () => {
    const r = parseWarPositions('tortelini 1 Bob 3 Carl 5 Dan 7 Eve 9 Fay 11', lineup, all)
    expect(r).toEqual({
      missingHome: 0,
      results: [1, 3, 5, 7, 9, 11].map((position, i) => ({ player_id: i + 1, position })),
    })
  })

  it('no distingue mayúsculas, acepta comas y = o :, y vale cualquier jugador del evento', () => {
    const r = parseWarPositions('Gus=2, tortelini: 1, bob 3, CARL,4 dan 5 eve 6', lineup, all)
    expect(r).toMatchObject({ missingHome: 0 })
    expect(r).toHaveProperty('results', expect.arrayContaining([{ player_id: 7, position: 2 }, { player_id: 1, position: 1 }]))
    expect(r).toHaveProperty('results.length', 6)
  })

  it('quien no sale en la lista cuenta como ausente', () => {
    const r = parseWarPositions('tortelini 1 Bob 2 Dan 4 Eve 5 Fay 6', lineup, all)
    expect(r).toMatchObject({ missingHome: 1 })
    expect(parseWarPositions('tortelini 1 Bob 2 Dan 4 Eve 5', lineup, all)).toMatchObject({ missingHome: 2 })
  })

  it('valida lo escrito: vacío, solo números, nombre sin número, desconocidos, repetidos, rango y ausentes', () => {
    expect(parseWarPositions('', lineup, all)).toEqual({ error: 'posEmpty' })
    expect(parseWarPositions('tortelini 1 Bob', lineup, all)).toMatchObject({ error: 'posNoNumber', vars: { name: 'Bob' } })
    expect(parseWarPositions('Zoe 1', lineup, all)).toMatchObject({ error: 'posUnknownPlayer', vars: { name: 'Zoe' } })
    expect(parseWarPositions('Bob 1, bob 2', lineup, all)).toMatchObject({ error: 'posRepeatedPlayer' })
    expect(parseWarPositions('Bob 13', lineup, all)).toMatchObject({ error: 'posMissing' })
    expect(parseWarPositions('tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 13', lineup, all)).toMatchObject({ error: 'posRange', vars: { pos: 13 } })
    expect(parseWarPositions('tortelini 1 Bob 1 Carl 3 Dan 4 Eve 5 Fay 6', lineup, all)).toMatchObject({ error: 'posRepeated', vars: { pos: 1 } })
    expect(parseWarPositions('tortelini 1 Bob 2 Carl 3', lineup, all)).toEqual({ error: 'posMissing' })
    expect(parseWarPositions('tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 6 Gus 7', lineup, all)).toMatchObject({ error: 'posCount' })
  })

  it('en carreras de 11 o 10 la posición máxima baja', () => {
    // Falta uno nuestro → 11 jugadores: el 12 ya no vale
    expect(parseWarPositions('tortelini 1 Bob 2 Dan 4 Eve 5 Fay 12', lineup, all)).toMatchObject({ error: 'posRange', vars: { racers: 11 } })
    expect(parseWarPositions('tortelini 1 Bob 2 Dan 4 Eve 5 Fay 11', lineup, all)).toMatchObject({ missingHome: 1 })
    // Faltan dos del rival → 10 jugadores
    expect(parseWarPositions('tortelini 1 Bob 2 Carl 3 Dan 4 Eve 5 Fay 11', lineup, all, 2)).toMatchObject({ error: 'posRange', vars: { racers: 10 } })
    // Uno nuestro y dos del rival: demasiados
    expect(parseWarPositions('tortelini 1 Bob 2 Dan 4 Eve 5 Fay 6', lineup, all, 2)).toEqual({ error: 'posTotalMissing' })
  })
})

describe('parseWarPositions con los jugadores del rival', () => {
  const rivals = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6']
  const mine = 'tortelini 1 Bob 3 Carl 5 Dan 7 Eve 9 Fay 11'

  it('apunta las posiciones de los rivales por nombre', () => {
    const r = parseWarPositions(mine + ' r1 2 R2 4 R3 6 R4 8 R5 10 R6 12', lineup, all, 0, rivals)
    expect(r).toMatchObject({ missingHome: 0 })
    expect(r).toHaveProperty('opponentResults', [2, 4, 6, 8, 10, 12].map((position, i) => ({ name: 'R' + (i + 1), position })))
  })

  it('con ausentes del rival hacen falta solo los que corren', () => {
    const r = parseWarPositions(mine + ' R1 2 R2 4 R3 6 R4 8 R5 10', lineup, all, 1, rivals)
    expect(r).toMatchObject({ missingHome: 0, opponentResults: expect.any(Array) })
    expect(parseWarPositions(mine + ' R1 2 R2 4 R3 6 R4 8 R5 10', lineup, all, 0, rivals)).toMatchObject({ error: 'posRivalCount', vars: { n: 5, expected: 6 } })
  })

  it('las posiciones no pueden repetirse entre los dos equipos y se comprueba el rango', () => {
    expect(parseWarPositions(mine + ' R1 1 R2 4 R3 6 R4 8 R5 10 R6 12', lineup, all, 0, rivals)).toMatchObject({ error: 'posRepeated', vars: { pos: 1 } })
    expect(parseWarPositions(mine + ' R1 2 R2 4 R3 6 R4 8 R5 10 R6 13', lineup, all, 0, rivals)).toMatchObject({ error: 'posRange' })
  })

  it('sin rivales nombrados no hay opponentResults', () => {
    expect(parseWarPositions(mine, lineup, all, 0, rivals)).not.toHaveProperty('opponentResults')
  })

  it('un nombre que no es de nadie sigue dando error', () => {
    expect(parseWarPositions(mine + ' Zoe 2', lineup, all, 0, rivals)).toMatchObject({ error: 'posUnknownPlayer' })
  })

  it('el buscador sugiere también a los rivales', () => {
    const out = positionChoices('r', lineup, rivals).map((c) => c.value)
    expect(out).toContain('R3 ')
  })
})

describe('positionChoices (buscador de nombres en /race)', () => {
  const values = (input: string | undefined) => positionChoices(input, lineup).map((c) => c.value)

  it('sin escribir nada sugiere a todos', () => {
    expect(values('')).toEqual(lineup.map((p) => `${p.name} `))
    expect(values(undefined)).toHaveLength(6)
  })

  it('filtra por lo que se escribe y completa el texto entero', () => {
    expect(values('bo')).toEqual(['Bob '])
    expect(values('tortelini 1 ca')).toEqual(['tortelini 1 Carl '])
  })

  it('no vuelve a sugerir a quien ya tiene puesto en la carrera', () => {
    const out = values('tortelini 1 Bob 3 ')
    expect(out).toHaveLength(4)
    expect(out.join('|')).not.toMatch(/tortelini 1 Bob 3 (tortelini|Bob) /)
    expect(values('tortelini 1 tor')).toEqual([])
  })

  it('no sugiere mientras se escribe un número ni cuando falta solo el número', () => {
    expect(values('tortelini 1')).toEqual([])
    expect(values('tortelini ')).toEqual([])
    expect(values('1 2')).toEqual([])
  })

  it('los valores caben en los 100 caracteres de Discord', () => {
    const long = ['A'.repeat(20), 'B'.repeat(20), 'C'.repeat(20), 'D'.repeat(20), 'E'.repeat(20), 'F'.repeat(20)].map((name, i) => ({ id: i + 1, name }))
    const out = positionChoices(`${long[0].name} 1 ${long[1].name} 2 ${long[2].name} 3 ${long[3].name} 4 `, long)
    expect(out.every((c) => c.value.length <= 100)).toBe(true)
  })
})

describe('parseLoungePosition', () => {
  it('acepta 1..24 con o sin ordinal', () => {
    expect(parseLoungePosition('17', 9)).toEqual({ missingHome: 0, results: [{ player_id: 9, position: 17 }] })
    expect(parseLoungePosition('3.º', 9)).toMatchObject({ results: [{ position: 3 }] })
    expect(parseLoungePosition('2nd', 9)).toMatchObject({ results: [{ position: 2 }] })
    expect(parseLoungePosition('25', 9)).toEqual({ error: 'posLounge' })
    expect(parseLoungePosition('1 2', 9)).toEqual({ error: 'posLounge' })
  })
})

describe('pistas', () => {
  it('findTrack por abreviatura, id o nombre', () => {
    expect(findTrack('rdkp')?.id).toBe('dk-pass')
    expect(findTrack('crown-city')?.id).toBe('crown-city')
    expect(findTrack('rainbow road')?.id).toBe('rainbow-road')
    expect(findTrack('sundae')?.id).toBe('sky-high-sundae')
    expect(findTrack('circuit')).toBeUndefined() // ambigua
    expect(findTrack('')).toBeUndefined()
  })

  it('trackChoices prioriza la abreviatura exacta y respeta el límite de 25', () => {
    expect(trackChoices('cc')[0]).toEqual({ name: 'CC · Crown City', value: 'CC' })
    expect(trackChoices('dkp').map((c) => c.value)).toContain('rDKP')
    expect(trackChoices('peach').map((c) => c.value)).toEqual(expect.arrayContaining(['PS', 'rPB']))
    expect(trackChoices('').length).toBe(25)
    expect(trackChoices('zzzz')).toEqual([])
  })
})

describe('alineación y número de carrera', () => {
  it('nextRaceNo es el mayor + 1', () => {
    expect(nextRaceNo([])).toBe(1)
    expect(nextRaceNo([{ race_no: 1 }, { race_no: 4 }])).toBe(5)
  })

  it('findLineupSlot por nombre, alias o número', () => {
    expect(findLineupSlot(lineup, 'bob')).toBe(1)
    expect(findLineupSlot(lineup, 'Peckmat = tortelini')).toBe(0)
    expect(findLineupSlot(lineup, '6')).toBe(5)
    expect(findLineupSlot(lineup, '7')).toBe(-1)
    expect(findLineupSlot(lineup, 'Gus')).toBe(-1)
  })

  it('lineupPlayers usa los ids guardados o, si no hay, los 6 primeros', () => {
    expect(lineupPlayers([7, 2], all).map((p) => p.name)).toEqual(['Gus', 'Bob'])
    expect(lineupPlayers([], all).map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6])
  })
})
