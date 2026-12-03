import { loungeStatsFor, type LoungeCardLabels, type LoungeSummary } from '../loungeCard.js'
import { rankColorInt } from '../loungeRanks.js'
import { RECENT_ROWS, type LastCardLabels, type LastSummary } from '../loungeLast.js'
import { msg, type BotLang } from './messages.js'
import type { Embed } from './types.js'

/** /stats en modo Lounge: un mensaje con la tarjeta de estadísticas como imagen (la dibuja api/table con kind=lounge). */

export { seasonScope, loungeStatsFor, type LoungeSummary } from '../loungeCard.js'

/** Color del borde si no se sabe el MMR; si se sabe, es el del rango actual del jugador */
const COLOR_LOUNGE = 0x22e07f
/** Diseño de la tarjeta si no se elige otro: el mismo que las tablas */
export const DEFAULT_CARD_DESIGN = 'official'

/** Textos de la tarjeta en el idioma elegido; `season` = null para todas las temporadas */
export function loungeCardLabels(lang: BotLang, season: number | null, last?: number): LoungeCardLabels {
  return {
    title: msg(lang, 'cardLounge'),
    season: last !== undefined ? msg(lang, 'scopeLast', { n: last }) : season === null ? msg(lang, 'loungeAllSeasons') : msg(lang, 'loungeSeason', { season }),
    rank: msg(lang, 'loungeRank'),
    mmr: msg(lang, 'loungeMmr'),
    tables: msg(lang, 'loungeTables'),
    net: msg(lang, 'loungeNet'),
    lastTen: msg(lang, 'loungeLastTen'),
    history: msg(lang, 'cardHistory'),
    averages: msg(lang, 'cardAverages'),
    all: msg(lang, 'loungeAll'),
    noSq: msg(lang, 'loungeNoSq'),
    rankCol: msg(lang, 'cardRankShort'),
    peak: msg(lang, 'cardPeak'),
    bestScore: msg(lang, 'cardBestWorst'),
    bestGain: msg(lang, 'cardBestGain'),
    worstLoss: msg(lang, 'cardWorstLoss'),
    avgRank: msg(lang, 'cardAvgRank'),
    max: msg(lang, 'cardMax'),
    wins: msg(lang, 'loungeWinRate'),
    streak: msg(lang, 'loungeStreak'),
  }
}

export type LoungeEmbedOptions = {
  loungeId: number
  /** Temporada pedida (sin indicar = la actual; 0 = todas) */
  season: number | undefined
  design?: string
  lang: BotLang
  siteUrl: string
  /** Cambia con el tiempo para que Discord no enseñe una imagen guardada de antes */
  version: string
}

/** El mensaje con la tarjeta; null si el periodo no tiene ninguna mesa */
export function loungeEmbed(summary: LoungeSummary, o: LoungeEmbedOptions): Embed | null {
  const { season, stats } = loungeStatsFor(summary, o.season)
  // Ficha recién creada (sin datos aún): la imagen los descarga al dibujarse
  if (!stats && summary.changes.length > 0) return null
  const params = new URLSearchParams({ kind: 'lounge', l: String(o.loungeId), design: o.design ?? DEFAULT_CARD_DESIGN, lang: o.lang, v: o.version })
  if (o.season !== undefined) params.set('season', String(o.season))
  const scope = season === null ? msg(o.lang, 'loungeAllSeasons') : msg(o.lang, 'loungeSeason', { season })
  return {
    title: msg(o.lang, 'loungeTitle', { name: summary.name }),
    // Una línea de texto por si la imagen no se puede ver
    description: stats ? `${scope} · ${msg(o.lang, 'loungeSummaryLine', { mmr: stats.mmr, tables: stats.tables, winRate: stats.winRate })}` : scope,
    url: o.siteUrl,
    color: stats ? rankColorInt(stats.mmr) : COLOR_LOUNGE,
    image: { url: `${o.siteUrl}/api/table?${params.toString()}` },
    footer: { text: msg(o.lang, 'web') },
  }
}

// --- /last ---------------------------------------------------------------------------------------

/** Textos de la tarjeta de las últimas mesas del Lounge en el idioma elegido */
export function lastCardLabels(lang: BotLang, summary: Pick<LastSummary, 'events' | 'total'>): LastCardLabels {
  return {
    title: msg(lang, 'cardLast'),
    subtitle: msg(lang, 'cardLoungeSubtitle'),
    shown: msg(lang, 'cardShown', { n: summary.events.length, total: summary.total }),
    history: msg(lang, 'cardHistoryLast', { n: summary.events.length }),
    recent: msg(lang, 'cardRecent', { n: Math.min(RECENT_ROWS, summary.events.length) }),
    date: msg(lang, 'colDate'),
    tier: msg(lang, 'colTier'),
    mode: msg(lang, 'colMode'),
    score: msg(lang, 'colScore'),
    place: msg(lang, 'colPlace'),
    position: msg(lang, 'colPosition'),
    change: msg(lang, 'colChange'),
    mmr: msg(lang, 'colMmr'),
    partnersAvg: msg(lang, 'colPAvg'),
    peak: msg(lang, 'cardPeak'),
    avgRank: msg(lang, 'cardRankShort'),
    net: msg(lang, 'loungeNet'),
  }
}


export type LastEmbedOptions = {
  loungeId: number
  count: number
  design?: string
  lang: BotLang
  siteUrl: string
  version: string
}

/** /last: la misma tarjeta que /stats, calculada solo con las últimas N mesas */
export function lastEmbed(summary: LastSummary, o: LastEmbedOptions): Embed {
  const params = new URLSearchParams({ kind: 'lounge', l: String(o.loungeId), last: String(o.count), design: o.design ?? DEFAULT_CARD_DESIGN, lang: o.lang, v: o.version })
  return {
    title: `${summary.name} · ${msg(o.lang, 'cardLast')}`,
    description: msg(o.lang, 'lastDescription', { n: summary.events.length, total: summary.total }),
    url: o.siteUrl,
    color: summary.mmr ?? summary.events[0]?.newMmr ? rankColorInt((summary.mmr ?? summary.events[0]?.newMmr) as number) : COLOR_LOUNGE,
    image: { url: `${o.siteUrl}/api/table?${params.toString()}` },
    footer: { text: msg(o.lang, 'web') },
  }
}

/** /last_list: gráfica de MMR y tabla de los últimos N eventos */
export function lastListEmbed(summary: LastSummary, o: LastEmbedOptions): Embed {
  const params = new URLSearchParams({ kind: 'last', l: String(o.loungeId), count: String(o.count), design: o.design ?? DEFAULT_CARD_DESIGN, lang: o.lang, v: o.version })
  const mmr = summary.mmr ?? summary.events[0]?.newMmr
  return {
    title: `${summary.name} · ${msg(o.lang, 'cardLast')}`,
    description: msg(o.lang, 'lastDescription', { n: summary.events.length, total: summary.total }),
    url: o.siteUrl,
    color: mmr ? rankColorInt(mmr) : COLOR_LOUNGE,
    image: { url: `${o.siteUrl}/api/table?${params.toString()}` },
    footer: { text: msg(o.lang, 'web') },
  }
}
