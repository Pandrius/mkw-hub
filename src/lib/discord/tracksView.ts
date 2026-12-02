import type { PlayerAnalytics } from '../playerAnalytics.js'
import type { StatsFilter } from '../stats.js'
import { MIN_TRACK_RACES } from '../playerAnalytics.js'
import { DEFAULT_TRACK_COUNT, showParam, type TracksCardLabels, type TracksShow } from '../tracksCard.js'
import { DEFAULT_CARD_DESIGN } from './loungeView.js'
import { msg, type BotLang } from './messages.js'
import type { Embed } from './types.js'

/** /stats mode:Tracks: el mensaje con la tarjeta de pistas (lógica pura, sin Discord ni base de datos). */

const COLOR_TRACKS = 0x28d7f5

const FILTER_KEY = { all: 'cardScopeAll', war: 'cardScopeWar', lounge: 'cardScopeLounge', sq: 'cardScopeSq' } as const

export function tracksCardLabels(lang: BotLang, filter: StatsFilter): TracksCardLabels {
  return {
    title: msg(lang, 'cardTracksTitle'),
    scope: msg(lang, FILTER_KEY[filter]),
    perWar: msg(lang, 'cardPerWar'),
    avgPos: msg(lang, 'cardAvgPos'),
    top6: msg(lang, 'cardTop6'),
    consistency: msg(lang, 'cardConsistency'),
    strongest: msg(lang, 'cardStrongest'),
    weakest: msg(lang, 'cardWeakest'),
    range: msg(lang, 'cardRange'),
    noKeyTracks: msg(lang, 'cardNoKeyTracks', { n: MIN_TRACK_RACES }),
    races: msg(lang, 'cardRaces'),
    events: msg(lang, 'cardEvents'),
    median: msg(lang, 'cardMedian'),
    win: msg(lang, 'cardWin'),
    podium: msg(lang, 'cardPodium'),
    ptsRace: msg(lang, 'cardPtsRace'),
    vsAvg: msg(lang, 'cardVsAvg'),
  }
}

export type TracksEmbedOptions = {
  profileId: string
  name: string
  filter: StatsFilter
  /** Cuántas mejores y/o peores pistas (por defecto 4; no cuenta con un rango) */
  count: number | undefined
  show: TracksShow
  design?: string
  lang: BotLang
  siteUrl: string
  /** Cambia con el tiempo para que Discord no enseñe una imagen guardada de antes */
  version: string
}

/** El mensaje con la tarjeta de pistas */
export function tracksEmbed(a: PlayerAnalytics, o: TracksEmbedOptions): Embed {
  const params = new URLSearchParams({
    kind: 'tracks',
    p: o.profileId,
    type: o.filter,
    n: String(o.count ?? DEFAULT_TRACK_COUNT),
    show: showParam(o.show),
    design: o.design ?? DEFAULT_CARD_DESIGN,
    lang: o.lang,
    v: o.version,
  })
  return {
    title: msg(o.lang, 'tracksTitle', { name: o.name }),
    // Una línea de texto por si la imagen no se puede ver
    description: msg(o.lang, 'tracksSummaryLine', { races: a.races, events: a.eventCount, avg: a.avgPos.toFixed(2), pts: a.perWar }),
    url: o.siteUrl,
    color: COLOR_TRACKS,
    image: { url: `${o.siteUrl}/api/table?${params.toString()}` },
    footer: { text: msg(o.lang, 'web') },
  }
}
