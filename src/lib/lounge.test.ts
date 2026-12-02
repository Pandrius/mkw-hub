import { describe, expect, it } from 'vitest'
import {
  bestGroup,
  computeLoungeStats,
  eventScore,
  findTableForChange,
  formatOf,
  matchLoungeEvents,
  matchWars,
  mmrSeries,
  parseChanges,
  partnerMmrBefore,
  teammateHighlights,
  teammateStats,
  worstGroup,
  topPercent,
  weekStart,
  type LoungeChange,
  type LoungeTable,
  placeInTable,
} from './lounge'

let nextId = 1
function change(over: Partial<LoungeChange> & { time: string }): LoungeChange {
  return {
    changeId: nextId++,
    season: 3,
    newMmr: 7000,
    delta: 0,
    reason: 'Table',
    score: 80,
    partnerScores: [],
    partnerIds: [],
    partnerMmrs: [],
    partnerNames: [],
    rank: 5,
    tier: 'C',
    numTeams: 12,
    numPlayers: 12,
    ...over,
  }
}

describe('eventScore', () => {
  it('suma los puntos 15-12-10-9... de las 12 carreras', () => {
    expect(eventScore(Array(12).fill(1))).toBe(180)
    expect(eventScore(Array(12).fill(12))).toBe(12)
    expect(eventScore([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toBe(82)
  })

  it('no es verificable si no son 12 carreras o hay posiciones de 24p', () => {
    expect(eventScore([1, 2, 3])).toBeNull()
    expect(eventScore([...Array(11).fill(1), 13])).toBeNull()
    expect(eventScore([...Array(11).fill(1), 0])).toBeNull()
  })
})

describe('parseChanges', () => {
  it('descarta lo que no tiene identificador y ordena por fecha', () => {
    const out = parseChanges(
      [
        { newMmr: 4600, mmrDelta: 0, reason: 'Placement', time: '2026-01-28T02:02:05Z' },
        { changeId: 2, newMmr: 7200, mmrDelta: 50, reason: 'Table', time: '2026-10-02T10:00:00Z', score: 90, partnerScores: [70], rank: 2, tier: 'SQ', numTeams: 6, numPlayers: 12 },
        { changeId: 1, newMmr: 7150, mmrDelta: -20, reason: 'Table', time: '2026-10-01T10:00:00Z', score: 60 },
      ],
      3,
    )
    expect(out.map((c) => c.changeId)).toEqual([1, 2])
    expect(out[1]).toMatchObject({ season: 3, score: 90, partnerScores: [70], tier: 'SQ', numTeams: 6 })
    expect(out[0]).toMatchObject({ partnerScores: [], rank: null, tier: null })
  })
})

describe('matchLoungeEvents', () => {
  const day = '2026-10-10'

  it('empareja por puntuación dentro del día jugado', () => {
    const c = change({ time: '2026-10-10T20:50:00Z', score: 97 })
    const m = matchLoungeEvents([{ id: 'e1', score: 97, playedOn: day, createdAt: '2026-10-10T21:30:00Z' }], [c])
    expect(m.get('e1')).toBe(c)
  })

  it('cubre cualquier zona horaria: de la tarde anterior a la madrugada siguiente', () => {
    const early = change({ time: '2026-10-09T12:00:00Z', score: 80 }) // ya es día 10 en UTC+12
    const late = change({ time: '2026-10-11T10:00:00Z', score: 81 }) // aún es día 10 en UTC-10, con retraso de la mesa
    const m = matchLoungeEvents(
      [
        { id: 'e1', score: 80, playedOn: day, createdAt: day },
        { id: 'e2', score: 81, playedOn: day, createdAt: day },
      ],
      [early, late],
    )
    expect([...m.keys()].sort()).toEqual(['e1', 'e2'])
  })

  it('no empareja si la puntuación es distinta', () => {
    const c = change({ time: '2026-10-10T20:50:00Z', score: 96 })
    expect(matchLoungeEvents([{ id: 'e1', score: 97, playedOn: day, createdAt: day }], [c]).size).toBe(0)
  })

  it('no empareja un cambio de otro día', () => {
    const before = change({ time: '2026-10-08T12:00:00Z', score: 97 })
    const after = change({ time: '2026-10-13T12:00:00Z', score: 97 })
    expect(matchLoungeEvents([{ id: 'e1', score: 97, playedOn: day, createdAt: day }], [before, after]).size).toBe(0)
  })

  it('un mismo cambio solo sirve para un evento', () => {
    const c = change({ time: '2026-10-10T20:50:00Z', score: 97 })
    const m = matchLoungeEvents(
      [
        { id: 'e1', score: 97, playedOn: day, createdAt: day },
        { id: 'e2', score: 97, playedOn: day, createdAt: day },
      ],
      [c],
    )
    expect(m.size).toBe(1)
  })

  it('respeta los cambios ya usados por otros eventos', () => {
    const c = change({ time: '2026-10-10T20:50:00Z', score: 97 })
    expect(matchLoungeEvents([{ id: 'e1', score: 97, playedOn: day, createdAt: day }], [c], [c.changeId]).size).toBe(0)
  })

  it('con dos mesas iguales elige la más cercana al mediodía del día jugado', () => {
    const near = change({ time: '2026-10-10T12:40:00Z', score: 80 })
    const far = change({ time: '2026-10-10T23:50:00Z', score: 80 })
    expect(matchLoungeEvents([{ id: 'e1', score: 80, playedOn: day, createdAt: day }], [far, near]).get('e1')).toBe(near)
  })

  it('eventos antiguos sin día: se crean al empezar, la mesa se verifica hasta un día después y no vale una de días antes', () => {
    const after = change({ time: '2026-10-12T22:11:00Z', score: 99 })
    expect(matchLoungeEvents([{ id: 'e1', score: 99, playedOn: null, createdAt: '2026-10-12T21:10:00Z' }], [after]).size).toBe(1)
    // Una mesa de días antes con la misma puntuación NO sirve (falso positivo)
    const old = change({ time: '2026-10-10T12:00:00Z', score: 70 })
    expect(matchLoungeEvents([{ id: 'e1', score: 70, playedOn: null, createdAt: '2026-10-12T12:00:00Z' }], [old]).size).toBe(0)
    // Pero sí la que se verificó poco antes de crearse el evento (se sube después de jugar)
    const recent = change({ time: '2026-10-12T08:00:00Z', score: 70 })
    expect(matchLoungeEvents([{ id: 'e1', score: 70, playedOn: null, createdAt: '2026-10-12T12:00:00Z' }], [recent]).size).toBe(1)
  })

  it('ignora las penalizaciones y bonos aunque lleven puntuación', () => {
    const strike = change({ time: '2026-10-10T20:50:00Z', score: 97, reason: 'Strike' })
    expect(matchLoungeEvents([{ id: 'e1', score: 97, playedOn: day, createdAt: day }], [strike]).size).toBe(0)
  })
})

describe('matchWars', () => {
  const table = (id: number, createdOn: string, a: number[], b: number[], numTeams = 2): LoungeTable => ({
    id,
    createdOn,
    tier: 'SQ',
    numTeams,
    numPlayers: 12,
    teams: [a, b].map((scores, i) => ({ rank: i + 1, scores: scores.map((score) => ({ score })) })),
  })
  const a = [90, 80, 75, 70, 40, 35]
  const b = [100, 85, 60, 55, 50, 45]
  const cand = { id: 'w1', playerScores: [35, 40, 70, 75, 80, 90], playedOn: '2026-10-10', createdAt: '2026-10-10T21:30:00Z' }

  it('empareja con la mesa 6v6 donde un equipo tiene las mismas puntuaciones, en cualquier orden', () => {
    const t = table(7, '2026-10-10T20:05:00Z', a, b)
    expect(matchWars([cand], [t]).get('w1')).toBe(t)
    const swapped = table(8, '2026-10-10T20:05:00Z', b, a)
    expect(matchWars([cand], [swapped]).get('w1')).toBe(swapped)
  })

  it('no empareja otras puntuaciones, mesas que no son 6v6 ni mesas de otro día', () => {
    expect(matchWars([cand], [table(1, '2026-10-10T20:05:00Z', [91, 80, 75, 70, 40, 35], b)]).size).toBe(0)
    expect(matchWars([cand], [table(2, '2026-10-10T20:05:00Z', a, b, 6)]).size).toBe(0)
    expect(matchWars([cand], [table(3, '2026-10-07T12:00:00Z', a, b)]).size).toBe(0)
  })

  it('solo verifica wars de exactamente 6 jugadores', () => {
    const t = table(7, '2026-10-10T20:05:00Z', a, b)
    expect(matchWars([{ ...cand, playerScores: [35, 40, 70, 75, 80] }], [t]).size).toBe(0)
  })
})

describe('computeLoungeStats', () => {
  it('sin mesas devuelve null', () => {
    expect(computeLoungeStats([])).toBeNull()
    expect(computeLoungeStats([change({ time: '2026-10-01T10:00:00Z', reason: 'Bonus', score: null })])).toBeNull()
  })

  const base: LoungeChange[] = [
    change({ time: '2026-10-05T10:00:00Z', newMmr: 7100, delta: 100, score: 100, tier: 'C', numTeams: 12, rank: 1, place: 1 }),
    change({ time: '2026-10-06T10:00:00Z', newMmr: 7000, delta: -100, score: 60, tier: 'SQ', numTeams: 6, rank: 4, place: 5, partnerScores: [80] }),
    change({ time: '2026-10-07T10:00:00Z', newMmr: 7150, delta: 150, score: 110, tier: 'SQ', numTeams: 6, rank: 1, place: 2, partnerScores: [90] }),
    change({ time: '2026-10-08T10:00:00Z', newMmr: 7200, delta: 50, score: 90, tier: 'C', numTeams: 12, rank: 3, place: 1 }),
  ]

  it('resumen: MMR, pico, victorias y medias', () => {
    const s = computeLoungeStats(base)!
    expect(s.tables).toBe(4)
    expect(s.mmr).toBe(7200)
    expect(s.peak.mmr).toBe(7200)
    expect(s.low.mmr).toBe(7000)
    expect(s.net).toBe(200)
    expect(s.wins).toBe(3)
    expect(s.winRate).toBe(75)
    expect(s.avgScore).toBe(90)
    expect(s.noSqAvgScore).toBe(95)
    expect(s.sqAvgScore).toBe(85)
    expect(s.bestScore).toEqual({ score: 110, time: '2026-10-07T10:00:00Z' })
    expect(s.worstScore?.score).toBe(60)
    expect(s.bestGain?.delta).toBe(150)
    expect(s.worstLoss?.delta).toBe(-100)
    expect(s.avgRank).toBe(2.3)
  })

  it('puesto individual en la mesa: empates comparten puesto', () => {
    const table = { id: 1, createdOn: '', tier: 'SQ', numTeams: 2, numPlayers: 4, teams: [{ rank: 1, scores: [{ score: 100 }, { score: 80 }] }, { rank: 2, scores: [{ score: 80 }, { score: 60 }] }] }
    expect(placeInTable(table, 100)).toBe(1)
    expect(placeInTable(table, 80)).toBe(2)
    expect(placeInTable(table, 60)).toBe(4)
    expect(placeInTable(table, 50)).toBeNull()
  })

  it('rachas de mesas ganando MMR', () => {
    const s = computeLoungeStats(base)!
    expect(s.streak).toEqual({ current: 2, best: 2 })
  })

  it('compañeros: tu puntuación frente a la media de tus compañeros en mesas por equipos', () => {
    const s = computeLoungeStats(base)!
    expect(s.partnerSplit.all).toMatchObject({ tables: 2, avgScore: 85, avgPartnerScore: 85, diff: 0, avgPartnerMmr: null, mmrTables: 0 })
    // Las dos mesas por equipos son SQ; las mesas del Lounge normal eran individuales (sin compañeros)
    expect(s.partnerSplit.sq).toMatchObject({ tables: 2, avgScore: 85, avgPartnerScore: 85, diff: 0 })
    expect(s.partnerSplit.lounge).toBeNull()
    const mixed = computeLoungeStats([...base, change({ time: '2026-10-09T10:00:00Z', score: 100, tier: 'CD', numTeams: 6, partnerScores: [60] })])!
    expect(mixed.partnerSplit.lounge).toMatchObject({ tables: 1, avgScore: 100, avgPartnerScore: 60, diff: 40 })
    expect(mixed.partnerSplit.all?.tables).toBe(3)
  })

  it('agrupa por formato y por tier', () => {
    const s = computeLoungeStats(base)!
    expect(s.byFormat.map((g) => [g.key, g.tables])).toEqual([
      ['ffa', 2],
      ['duo', 2],
    ])
    expect(s.byFormat[1]).toMatchObject({ avgScore: 85, avgDelta: 25, winRate: 50 })
    expect(s.byTier.map((g) => g.key).sort()).toEqual(['C', 'SQ'])
  })

  it('últimas 10 mesas', () => {
    expect(computeLoungeStats(base)!.lastTen).toEqual({ wins: 3, losses: 1, gain: 200, avgScore: 90 })
    expect(computeLoungeStats(base.slice(0, 2))!.lastTen).toBeNull()
  })

  it('usa la hora local para el día y la hora', () => {
    const s = computeLoungeStats([change({ time: '2026-10-05T23:30:00Z', delta: 10 })], 120)!
    // 23:30 UTC + 2 h = 01:30 del martes 6
    expect(s.byHour.map((g) => g.key)).toEqual(['1'])
    expect(s.byWeekday.map((g) => g.key)).toEqual(['2'])
  })

  it('mesas por semana', () => {
    const s = computeLoungeStats(base)!
    expect(s.weekly).toEqual([{ week: '2026-10-05', tables: 4, delta: 200 }])
    expect(weekStart('2026-10-11T23:59:00Z')).toBe('2026-10-05')
    expect(weekStart('2026-10-12T00:00:00Z')).toBe('2026-10-12')
  })
})

describe('MMR de los compañeros', () => {
  const sqChange = (id: number, time: string, score: number, newMmr: number, delta: number, partnerScores: number[], partnerIds: number[], partnerMmrs: (number | null)[] = []) =>
    change({ changeId: id, time, tier: 'SQ', numTeams: 6, score, newMmr, delta, partnerScores, partnerIds, partnerMmrs })

  it('partnerMmrBefore: el cambio de esa mesa en el historial del compañero, menos lo que subió', () => {
    const own = sqChange(1, '2026-10-14T01:59:59Z', 102, 7360, 173, [84], [72449])
    const theirs = [
      sqChange(9, '2026-10-14T01:59:59Z', 84, 6498, 173, [102], [14073]),
      sqChange(8, '2026-10-12T19:00:00Z', 84, 6000, 20, [90], [1]),
    ]
    expect(partnerMmrBefore(own, 84, theirs)).toBe(6325)
    expect(partnerMmrBefore(own, 85, theirs)).toBeNull()
    expect(partnerMmrBefore({ ...own, time: '2026-10-14T05:00:00Z' }, 84, theirs)).toBeNull()
  })

  it('media de MMR de los compañeros y la tuya en las mismas mesas, solo con las que se conocen', () => {
    const rows = [
      sqChange(1, '2026-10-05T10:00:00Z', 100, 7100, 100, [80, 70], [1, 2], [6000, 6200]), // tú antes: 7000; compañeros: 6100
      sqChange(2, '2026-10-06T10:00:00Z', 90, 7150, 50, [80], [3], [6800]), // tú antes: 7100; compañero: 6800
      sqChange(3, '2026-10-07T10:00:00Z', 90, 7150, 50, [80], [4]), // sin MMR conocido: no cuenta para el MMR
    ]
    const p = computeLoungeStats(rows)!.partnerSplit.sq!
    expect(p.tables).toBe(3)
    expect(p.mmrTables).toBe(2)
    expect(p.avgPartnerMmr).toBe(6450)
    expect(p.avgOwnMmr).toBe(7050)
  })

  it('con algún compañero desconocido usa los que sí se conocen', () => {
    const rows = [sqChange(1, '2026-10-05T10:00:00Z', 100, 7100, 100, [80, 70], [1, 2], [6000, null])]
    expect(computeLoungeStats(rows)!.partnerSplit.sq?.avgPartnerMmr).toBe(6000)
  })
})

describe('compañeros de SQ', () => {
  const sq = (id: number, delta: number, score: number, partnerIds: number[], partnerScores: number[], names: (string | null)[], mmrs: (number | null)[] = []) =>
    change({ changeId: id, time: `2026-10-${String(id).padStart(2, '0')}T10:00:00Z`, tier: 'SQ', numTeams: 6, delta, score, partnerIds, partnerScores, partnerNames: names, partnerMmrs: mmrs })
  const rows = [
    sq(1, 100, 100, [10], [80], ['Ana'], [6000]),
    sq(2, 80, 95, [10], [90], ['Ana'], [6200]),
    sq(3, -30, 70, [10], [60], ['Ana'], [6100]),
    sq(4, -120, 60, [20], [95], ['Bob']),
    sq(5, -90, 62, [20], [90], ['Bob']),
    sq(6, 40, 90, [20, 30], [88, 70], ['Bob', 'Cris']),
    sq(7, 200, 110, [30], [85], ['Cris']),
  ]

  it('agrupa por compañero con mesas, MMR neto, % que sube y puntuaciones', () => {
    const list = teammateStats(rows)
    expect(list.map((m) => [m.name, m.tables])).toEqual([
      ['Ana', 3],
      ['Bob', 3],
      ['Cris', 2],
    ])
    const ana = list[0]
    expect(ana).toMatchObject({ net: 150, avgDelta: 50, winRate: 67, theirAvgScore: 76.7, myAvgScore: 88.3, avgMmr: 6100 })
    expect(list[1].avgMmr).toBeNull()
  })

  it('destacados: más jugado, con quien más ganas y pierdes, mejor por mesa y mayor MMR', () => {
    const h = teammateHighlights(teammateStats(rows))
    expect(h.mostPlayed?.name).toBe('Ana')
    expect(h.bestNet?.name).toBe('Cris') // 40 + 200 = 240 frente a 150 de Ana
    expect(h.worstNet?.name).toBe('Bob') // −120 − 90 + 40 = −170
    expect(h.bestAvg?.name).toBe('Ana') // Cris tiene solo 2 mesas: no cuenta (mínimo 3)
    expect(h.bestScore?.name).toBe('Bob')
    expect(h.highestMmr?.name).toBe('Ana')
  })

  it('sin pérdidas ni ganancias netas no hay mejor ni peor compañero', () => {
    const only = teammateHighlights(teammateStats([sq(1, 50, 90, [1], [80], ['X']), sq(2, 40, 90, [1], [80], ['X'])]))
    expect(only.worstNet).toBeNull()
    expect(only.bestNet?.name).toBe('X')
  })

  it('computeLoungeStats incluye los compañeros de SQ y la mesa con más y menos «carry»', () => {
    const s = computeLoungeStats(rows)!
    expect(s.teammates?.list).toHaveLength(3)
    expect(s.carry.best?.change.changeId).toBe(7) // 110 − 85 = +25
    expect(s.carry.worst?.change.changeId).toBe(4) // 60 − 95 = −35
    expect(computeLoungeStats([change({ time: '2026-10-01T10:00:00Z' })])!.teammates).toBeNull()
  })

  it('worstGroup devuelve el peor grupo con suficientes mesas', () => {
    const g = (key: string, tables: number, avgDelta: number) => ({ key, tables, avgScore: 0, avgDelta, winRate: 0 })
    expect(worstGroup([g('a', 2, -90), g('b', 6, 10), g('c', 9, -30)])?.key).toBe('c')
    expect(worstGroup([g('a', 2, -90)])).toBeNull()
  })
})

describe('utilidades', () => {
  it('bestGroup exige un mínimo de mesas', () => {
    const g = (key: string, tables: number, avgDelta: number) => ({ key, tables, avgScore: 0, avgDelta, winRate: 0 })
    expect(bestGroup([g('a', 2, 90), g('b', 6, 10), g('c', 9, 30)])?.key).toBe('c')
    expect(bestGroup([g('a', 2, 90)])).toBeNull()
  })

  it('formatOf y topPercent', () => {
    expect(formatOf(12)).toBe('ffa')
    expect(formatOf(2)).toBe('war')
    expect(formatOf(5)).toBeNull()
    expect(topPercent(612, 27153)).toBe(2.3)
    expect(topPercent(null, 100)).toBeNull()
    expect(topPercent(200, 100)).toBeNull()
  })

  it('mmrSeries ordena por fecha', () => {
    const s = mmrSeries([change({ time: '2026-10-02T00:00:00Z', newMmr: 2 }), change({ time: '2026-10-01T00:00:00Z', newMmr: 1 })])
    expect(s.map((p) => p.mmr)).toEqual([1, 2])
  })
})

describe('findTableForChange', () => {
  const t = (id: number, verifiedOn: string, playerId: number, score: number): LoungeTable => ({
    id,
    createdOn: verifiedOn,
    verifiedOn,
    tier: 'C',
    numTeams: 12,
    numPlayers: 12,
    teams: [{ rank: 1, scores: [{ score, playerId }] }],
  })
  const c = change({ time: '2026-10-14T01:59:59Z', score: 102 })

  it('encuentra la mesa del jugador con esa puntuación verificada a la hora del cambio', () => {
    const mine = t(5, '2026-10-14T01:59:50Z', 14073, 102)
    const others = [t(6, '2026-10-14T01:59:50Z', 99, 102), t(7, '2026-10-14T01:59:50Z', 14073, 101), t(8, '2026-10-13T12:00:00Z', 14073, 102)]
    expect(findTableForChange(c, 14073, [...others, mine])).toBe(mine)
  })

  it('devuelve null si no hay ninguna que cuadre', () => {
    expect(findTableForChange(c, 14073, [t(6, '2026-10-14T01:59:50Z', 99, 102)])).toBeNull()
  })
})
