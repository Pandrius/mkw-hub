import { getTrack } from '../../data/tracks.js'
import { normalize } from '../teamRank.js'
import { parseTime } from '../time.js'
import type { EventDetail, EventKind } from '../events'
import type { TimedResult } from '../form'
import { DEFAULT_LAST, MAX_LAST_LIST, type LastSummary } from '../loungeLast.js'
import { lastEmbed, lastListEmbed, loungeEmbed, type LoungeSummary } from './loungeView.js'
import { msg, type BotLang, type BotMessageKey } from './messages.js'
import {
  RACES_PER_EVENT,
  findLineupSlot,
  findTrack,
  inGameName,
  isParseError,
  lineupPlayers,
  nextRaceNo,
  parseLoungePosition,
  parsePlayerList,
  parseWarPositions,
  positionChoices,
  trackChoices,
  type LineupPlayer,
} from './parse.js'
import { helpEmbed } from './help.js'
import { finishSummaryEmbed, scoreboardEmbed } from './render.js'
import { loungeCompareEmbed, loungeCompareModel, type Relation } from './loungeCompare.js'
import { asFilter, compareEmbed, selectTimeline, trackCompareModel, trackEmbed } from './statsView.js'
import { computePlayerAnalytics } from '../playerAnalytics.js'
import { parseTracksShow } from '../tracksCard.js'
import { tracksEmbed } from './tracksView.js'
import { buildWarTable } from '../warTable.js'
import { parseTablePlayers, parseTableExtras, tableEmbed, type TableTeamInput } from './tableView.js'
import { achEmbed, achEntries, achChoices, defaultEntry, findEntry } from './achView.js'
import { allTimesEmbed, categoryOf, clock, modeLabel, playerTimeEmbed, teamTimeEmbed, trackLabel, type TimeRow, type TtCategory, type TtMode } from './timeView.js'
import {
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type CommandOption,
  type Embed,
  type Interaction,
  type InteractionResponse,
  type MessageData,
} from './types.js'

/**
 * Lógica de los comandos del bot. No sabe nada de HTTP ni de Supabase: recibe la interacción
 * ya verificada y un BotStore (en producción, src/lib/discord/store.ts; en los tests, uno falso).
 *
 * Evento activo: uno por canal de Discord (o MD con el bot). Así toda la war de un equipo se
 * lleva en su canal y cualquiera con permiso puede registrar carreras sin indicar el evento.
 */

export type TeamRef = { id: number; name: string; tag: string; /** Logo oficial en MKC (si lo tiene) */ logoUrl?: string | null }

export type ActiveEvent = { eventId: string; lineup: number[] }

export type CreateEventArgs = {
  kind: EventKind
  teamTag: string
  opponentTag: string
  players: string[]
  teamId: number | null
  teamName: string | null
  opponentTeamId: number | null
  opponentName: string | null
  /** Nombres de los jugadores del rival (opcional: sin ellos no se apuntan sus posiciones ni hay tabla) */
  opponentPlayers: string[]
}

/** Acceso a datos. `actor` es el id del perfil de MKW Hub de quien ejecuta el comando. */
export interface BotStore {
  profileForDiscord(discordUserId: string): Promise<string | null>
  getActive(channelId: string): Promise<ActiveEvent | null>
  setActive(channelId: string, active: ActiveEvent, startedBy: string): Promise<void>
  setLineup(channelId: string, lineup: number[]): Promise<void>
  getEvent(eventId: string): Promise<EventDetail | null>
  teamsOf(profileId: string): Promise<TeamRef[]>
  teamsByTag(tag: string): Promise<TeamRef[]>
  canEdit(actor: string, eventId: string): Promise<boolean>
  createEvent(actor: string, args: CreateEventArgs): Promise<string>
  addPlayer(actor: string, eventId: string, entry: string): Promise<number>
  saveRace(
    actor: string,
    eventId: string,
    raceNo: number,
    trackId: string,
    results: { player_id: number; position: number }[],
    missingHome: number,
    missingAway: number,
    isSection: boolean,
    opponentResults: { name: string; position: number }[] | null,
  ): Promise<void>
  finishEvent(actor: string, eventId: string): Promise<void>
  deleteRace(actor: string, eventId: string, raceNo: number): Promise<void>
  deleteEvent(actor: string, eventId: string): Promise<void>
  /** Equipos de la web cuyo nombre o tag contiene el texto (para autocompletar y resolver /table) */
  searchTeams(query: string): Promise<TeamRef[]>
  teamById(id: number): Promise<TeamRef | null>
  /** Cuenta del Lounge de un Discord (esté o no en MKW Hub); null si no tiene cuenta en el Lounge */
  loungePlayer(discordUserId: string): Promise<{ loungeId: number; name: string } | null>
  /** Últimas mesas del Lounge de un jugador del Lounge (las más recientes primero), de la última actualización guardada */
  lastLoungeEvents(loungeId: number, count: number): Promise<LastSummary>
  /** Cuenta del Lounge y su historial de MMR, de la última actualización guardada; null si aún no hay datos */
  lounge(loungeId: number): Promise<LoungeSummary | null>
  /** Todas las carreras de eventos finalizados de un perfil (para estadísticas) */
  timeline(profileId: string): Promise<TimedResult[]>
  /** Nombre de usuario del perfil en MKW Hub */
  profileName(profileId: string): Promise<string>
  /** Guarda el tiempo de un Discord (con o sin perfil en la web) sustituyendo al que tuviera en esa pista y modo; devuelve el anterior (null si no había) */
  setTime(discordId: string, displayName: string, t: { trackId: string; category: TtCategory; nita: boolean; timeMs: number; proofUrl: string | null }): Promise<number | null>
  /** Borra el tiempo del usuario en esa pista y modo; devuelve el que tenía (null si no tenía) */
  deleteTime(discordId: string, trackId: string, category: TtCategory, nita: boolean): Promise<number | null>
  /** Borra el tiempo de OTRA persona (falso, por ejemplo): solo editores de contrarreloj, moderadores y admins; si no, lanza «forbidden» */
  modDeleteTime(actor: string, targetDiscordId: string, trackId: string, category: TtCategory, nita: boolean): Promise<number | null>
  /** Tiempos de una persona (de una pista o de todas): por su perfil y/o por su Discord ID */
  timesOf(who: { profileId: string | null; discordId: string }, category: TtCategory, nita: boolean, trackId?: string): Promise<TimeRow[]>
  /** Tiempos de los miembros de un equipo (de una pista o de todas) */
  teamTimes(teamId: number, category: TtCategory, nita: boolean, trackId?: string): Promise<TimeRow[]>
}

/** `lang`: idioma de las respuestas; por defecto inglés para todos, sea cual sea el idioma de Discord de quien escribe */
export type BotOptions = { siteUrl: string; lang?: BotLang }

type Ctx = { i: Interaction; store: BotStore; lang: BotLang; siteUrl: string }

/** Error que se muestra tal cual al usuario (mensaje efímero) */
class UserError extends Error {
  readonly key: BotMessageKey
  readonly vars?: Record<string, string | number>
  constructor(key: BotMessageKey, vars?: Record<string, string | number>) {
    super(key)
    this.key = key
    this.vars = vars
  }
}

const NO_MENTIONS = { parse: [] as string[] }

export const reply = (data: MessageData, ephemeral = false): InteractionResponse => ({
  type: ResponseType.ChannelMessage,
  data: { allowed_mentions: NO_MENTIONS, ...data, ...(ephemeral ? { flags: EPHEMERAL } : {}) },
})

const update = (data: MessageData): InteractionResponse => ({
  type: ResponseType.UpdateMessage,
  data: { allowed_mentions: NO_MENTIONS, components: [], ...data },
})

/** Traduce los errores de la base de datos (create_event, save_race…) a un texto para el usuario. */
export function errorText(lang: BotLang, error: unknown): string {
  if (error instanceof UserError) return msg(lang, error.key, error.vars)
  const m = error instanceof Error ? error.message : String(error)
  if (/could not find the (function|table)|schema cache|does not exist/i.test(m)) return msg(lang, 'notConfigured')
  if (/^forbidden: only the creator/i.test(m)) return msg(lang, 'deleteForbidden')
  if (/^forbidden/i.test(m)) return msg(lang, 'forbidden')
  if (/has no races/i.test(m)) return msg(lang, 'finishNoRaces')
  // Solo los errores pensados para el usuario ("invalid: …") se muestran tal cual; el resto, genérico
  if (/^invalid:/i.test(m)) return msg(lang, 'error', { message: m.replace(/^invalid:\s*/i, '') })
  return msg(lang, 'unexpected')
}

/** Opciones del comando (o del subcomando) como objeto nombre → valor */
function optionsOf(options: CommandOption[] | undefined): Record<string, string | number | boolean | undefined> {
  const out: Record<string, string | number | boolean | undefined> = {}
  for (const o of options ?? []) out[o.name] = o.value
  return out
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const int = (v: unknown) => (typeof v === 'number' ? v : undefined)
const discordUserId = (i: Interaction) => i.member?.user.id ?? i.user?.id

async function requireActor({ i, store, siteUrl }: Ctx): Promise<string> {
  const id = discordUserId(i)
  const actor = id ? await store.profileForDiscord(id) : null
  if (!actor) throw new UserError('notLinked', { site: siteUrl })
  return actor
}

function requireChannel({ i }: Ctx): string {
  if (!i.channel_id) throw new UserError('noChannel')
  return i.channel_id
}

/** Evento activo del canal con sus datos; error si no hay o (con mustBeOpen) si ya está finalizado */
async function requireEvent(ctx: Ctx, mustBeOpen: boolean): Promise<{ active: ActiveEvent; detail: EventDetail }> {
  const active = await ctx.store.getActive(requireChannel(ctx))
  const detail = active ? await ctx.store.getEvent(active.eventId) : null
  if (!active || !detail) throw new UserError('noEvent')
  if (mustBeOpen && detail.event.status !== 'open') throw new UserError('eventFinished')
  return { active, detail }
}

const boardFor = (ctx: Ctx, detail: EventDetail, lineup: LineupPlayer[]): Embed =>
  scoreboardEmbed(detail, ctx.lang, ctx.siteUrl, lineup)

// --- /event start ----------------------------------------------------------------------------
async function startEvent(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const channel = requireChannel(ctx)
  const kind: EventKind = opts.kind === 'lounge' ? 'lounge' : 'war'
  const [actor, current] = await Promise.all([requireActor(ctx), ctx.store.getActive(channel)])
  // En un lounge el jugador es siempre quien lo apunta; en una war, los 6 de `players`
  const players =
    kind === 'lounge'
      ? [await ctx.store.profileName(actor).catch(() => ctx.i.member?.user.username ?? ctx.i.user?.username ?? '')]
      : parsePlayerList(str(opts.players))
  if (kind === 'war' && players.length !== 6) throw new UserError('warNeedsSix', { n: players.length })
  if (current && opts.force !== true) {
    const old = await ctx.store.getEvent(current.eventId)
    if (old?.event.status === 'open') throw new UserError('eventOpenHere')
  }
  // Forzar solo puede quien también puede editar el evento abierto que se sustituye
  if (current && opts.force === true && !(await ctx.store.canEdit(actor, current.eventId))) {
    const old = await ctx.store.getEvent(current.eventId)
    if (old?.event.status === 'open') throw new UserError('forbidden')
  }

  const args: CreateEventArgs = {
    kind,
    teamTag: '',
    opponentTag: '',
    players,
    teamId: null,
    teamName: null,
    opponentTeamId: null,
    opponentName: null,
    opponentPlayers: [],
  }
  if (kind === 'war') {
    // Como en la web: por defecto, el primer equipo del usuario; con tag, el suyo que coincida
    const tag = str(opts.tag)?.trim() ?? ''
    const rawRival = str(opts.opponent)?.trim() ?? ''
    // El rival puede venir del buscador (team:<id>) o escrito a mano (su tag)
    const picked = /^team:(\d+)$/.exec(rawRival)
    const pickedTeam = picked ? await ctx.store.teamById(Number(picked[1])) : null
    const rival = pickedTeam ? pickedTeam.tag : rawRival
    const [mine, rivals] = await Promise.all([ctx.store.teamsOf(actor), pickedTeam ? [pickedTeam] : rival ? ctx.store.teamsByTag(rival) : []])
    const team = tag ? mine.find((t) => t.tag.toLowerCase() === tag.toLowerCase()) : mine[0]
    const opponent = rivals.length === 1 && rivals[0].id !== team?.id ? rivals[0] : undefined
    Object.assign(args, {
      teamTag: tag || team?.tag || '',
      opponentTag: rival,
      teamId: team?.id ?? null,
      teamName: team?.name ?? null,
      opponentTeamId: opponent?.id ?? null,
      opponentName: opponent?.name ?? null,
      opponentPlayers: parsePlayerList(str(opts.opponent_players)).slice(0, 6),
    })
  }

  const eventId = await ctx.store.createEvent(actor, args)
  const detail = await ctx.store.getEvent(eventId)
  if (!detail) throw new UserError('noEvent')
  const lineup = kind === 'war' ? lineupPlayers([], detail.players) : []
  await ctx.store.setActive(channel, { eventId, lineup: lineup.map((p) => p.id) }, actor)
  return reply({
    content: msg(ctx.lang, 'started', { kind: kind === 'war' ? 'War' : 'Lounge' }),
    embeds: [boardFor(ctx, detail, lineup)],
  })
}

// --- /event show --------------------------------------------------------------------------------
async function showEvent(ctx: Ctx): Promise<InteractionResponse> {
  const { active, detail } = await requireEvent(ctx, false)
  return reply({ embeds: [boardFor(ctx, detail, lineupPlayers(active.lineup, detail.players))] })
}

// --- /event finish (con confirmación por botones) -------------------------------------------
async function askFinish(ctx: Ctx): Promise<InteractionResponse> {
  const actor = await requireActor(ctx)
  const { detail } = await requireEvent(ctx, true)
  if (detail.races.length === 0) throw new UserError('finishNoRaces')
  if (!(await ctx.store.canEdit(actor, detail.event.id))) throw new UserError('forbidden')
  return reply({
    content: msg(ctx.lang, 'finishConfirm'),
    embeds: [finishSummaryEmbed(detail, ctx.lang, ctx.siteUrl)],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 4, label: msg(ctx.lang, 'finishYes'), custom_id: `finish:${detail.event.id}` },
          { type: 2, style: 2, label: msg(ctx.lang, 'finishNo'), custom_id: `cancel:${detail.event.id}` },
        ],
      },
    ],
  })
}

/** Botones de confirmación: finish:<evento>, delrace:<evento>:<n>, delevent:<evento> y cancel:<evento> */
async function onButton(ctx: Ctx): Promise<InteractionResponse> {
  const [action, eventId, extra] = (ctx.i.data?.custom_id ?? '').split(':')
  if (action === 'cancel') return update({ content: msg(ctx.lang, 'cancelled') })
  if (!eventId) throw new UserError('unknownCommand')

  if (action === 'finish') {
    const actor = await requireActor(ctx)
    await ctx.store.finishEvent(actor, eventId)
    const detail = await ctx.store.getEvent(eventId)
    // Al terminar una war se hace sola la tabla con los puntos de cada jugador
    const table = detail ? await finalTable(ctx, detail).catch(() => null) : null
    return update({ content: msg(ctx.lang, 'finished'), embeds: detail ? [boardFor(ctx, detail, []), ...(table ? [table] : [])] : [] })
  }
  if (action === 'delrace') {
    const raceNo = Number(extra)
    if (!Number.isInteger(raceNo)) throw new UserError('unknownCommand')
    const actor = await requireActor(ctx)
    await ctx.store.deleteRace(actor, eventId, raceNo)
    const [active, detail] = await Promise.all([ctx.store.getActive(requireChannel(ctx)), ctx.store.getEvent(eventId)])
    return update({
      content: msg(ctx.lang, 'raceDeleted', { n: raceNo }),
      embeds: detail ? [boardFor(ctx, detail, lineupPlayers(active?.eventId === eventId ? active.lineup : [], detail.players))] : [],
    })
  }
  if (action === 'delevent') {
    const actor = await requireActor(ctx)
    await ctx.store.deleteEvent(actor, eventId)
    return update({ content: msg(ctx.lang, 'eventDeleted'), embeds: [] })
  }
  throw new UserError('unknownCommand')
}

/** Tabla (imagen) de una war terminada: los jugadores con sus puntos, con tags y logos de los equipos de la web si los hay */
async function finalTable(ctx: Ctx, detail: EventDetail): Promise<Embed | null> {
  const { event, players, races } = detail
  if (event.kind !== 'war' || races.length === 0) return null
  // Sin los jugadores de los dos equipos en todas las carreras no hay tabla
  if (races.some((r) => !r.opponent_results || r.opponent_results.length === 0)) return null
  const table = buildWarTable(players, races, event.opponent_players, event.penalties ?? [])
  const [homeTeam, awayTeam] = await Promise.all([
    event.team_id ? ctx.store.teamById(event.team_id) : null,
    event.opponent_team_id ? ctx.store.teamById(event.opponent_team_id) : null,
  ])
  const homePlayers = table.players.filter((p) => p.races > 0).map((p) => ({ name: p.player.name, points: String(p.points) }))
  // Los puntos de los ausentes (DC) van en una fila más, para que el total de la tabla sea el de la war
  if (table.missingPoints) homePlayers.push({ name: 'DC', points: String(table.missingPoints) })
  const awayPlayers = table.opponentPlayers.filter((p) => p.races > 0).map((p) => ({ name: p.name, points: String(p.points) }))
  const side = (tag: string, fallback: string, team: TeamRef | null, list: TableTeamInput['players']): TableTeamInput => ({
    tag: tag || team?.tag || fallback,
    name: team?.name ?? '',
    logoUrl: team?.logoUrl ?? null,
    players: list,
  })
  const embed = tableEmbed(
    { title: '', home: side(event.team_tag ?? '', 'Home', homeTeam, homePlayers), away: side(event.opponent_tag ?? '', 'Away', awayTeam, awayPlayers) },
    ctx.lang,
    ctx.siteUrl,
  )
  return isParseError(embed) ? null : embed
}

const confirmButtons = (ctx: Ctx, yesLabel: string, yesId: string, cancelId: string) => [
  {
    type: 1 as const,
    components: [
      { type: 2 as const, style: 4, label: yesLabel, custom_id: yesId },
      { type: 2 as const, style: 2, label: msg(ctx.lang, 'finishNo'), custom_id: cancelId },
    ],
  },
]

// --- /delete race y /delete event (con confirmación por botones) ------------------------------
async function askDeleteRace(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const [actor, { detail }] = await Promise.all([requireActor(ctx), requireEvent(ctx, true)])
  const n = int(opts.number) ?? 0
  const race = detail.races.find((r) => r.race_no === n)
  if (!race) throw new UserError('deleteRaceNone', { n })
  if (!(await ctx.store.canEdit(actor, detail.event.id))) throw new UserError('forbidden')
  const track = getTrack(race.track_id)
  return reply({
    content: msg(ctx.lang, 'deleteRaceConfirm', { n, track: track?.abbr ?? race.track_id }),
    components: confirmButtons(ctx, msg(ctx.lang, 'deleteRaceYes'), `delrace:${detail.event.id}:${n}`, `cancel:${detail.event.id}`),
  })
}

async function askDeleteEvent(ctx: Ctx): Promise<InteractionResponse> {
  await requireActor(ctx)
  const { detail } = await requireEvent(ctx, false)
  return reply({
    content: msg(ctx.lang, 'deleteEventConfirm', { races: detail.races.length }),
    components: confirmButtons(ctx, msg(ctx.lang, 'deleteEventYes'), `delevent:${detail.event.id}`, `cancel:${detail.event.id}`),
  })
}

// --- /race y /fix -----------------------------------------------------------------------
async function saveRace(ctx: Ctx, opts: Record<string, unknown>, fix: boolean): Promise<InteractionResponse> {
  const [actor, { active, detail }] = await Promise.all([requireActor(ctx), requireEvent(ctx, true)])
  const track = findTrack(str(opts.track))
  if (!track) throw new UserError('unknownTrack', { track: str(opts.track) ?? '' })

  const given = int(opts.number)
  const raceNo = given ?? nextRaceNo(detail.races)
  if (raceNo > RACES_PER_EVENT) throw new UserError(given ? 'raceNoRange' : 'eventFull')
  if (raceNo < 1) throw new UserError('raceNoRange')

  const isWar = detail.event.kind === 'war'
  const missingAway = isWar ? (int(opts.missing_opponent) ?? 0) : 0
  const lineup = lineupPlayers(active.lineup, detail.players)
  const positions = str(opts.positions) ?? ''
  const parsed = isWar
    ? parseWarPositions(positions, lineup, detail.players, missingAway, detail.event.opponent_players ?? [])
    : parseLoungePosition(positions, detail.players[0]?.id ?? 0)
  if (isParseError(parsed)) throw new UserError(parsed.error, parsed.vars)

  const previous = detail.races.find((r) => r.race_no === raceNo)
  const existed = Boolean(previous)
  // Sin indicar `section`, una carrera corregida conserva si era tramo
  const section = typeof opts.section === 'boolean' ? opts.section : (previous?.is_section ?? false)
  await ctx.store.saveRace(actor, detail.event.id, raceNo, track.id, parsed.results, parsed.missingHome, missingAway, section, parsed.opponentResults ?? null)
  const updated = (await ctx.store.getEvent(detail.event.id)) ?? detail
  return reply({
    content:
      msg(ctx.lang, fix || existed ? 'raceFixed' : 'raceSaved', { n: raceNo, track: `${track.abbr} · ${track.name}` }) +
      (section ? `
${msg(ctx.lang, 'sectionNote')}` : ''),
    embeds: [boardFor(ctx, updated, lineup)],
  })
}

// --- /sub ---------------------------------------------------------------------------------------
async function substitute(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const [actor, { detail, active }] = await Promise.all([requireActor(ctx), requireEvent(ctx, true)])
  if (detail.event.kind !== 'war') throw new UserError('subWarOnly')

  const lineup = lineupPlayers(active.lineup, detail.players)
  const out = str(opts.out) ?? ''
  const slot = findLineupSlot(lineup, out)
  if (slot < 0) throw new UserError('subUnknownOut', { name: out })

  const entry = (str(opts.in) ?? '').trim()
  const name = inGameName(entry)
  const known = detail.players.find((p) => p.name.toLowerCase() === name.toLowerCase())
  if (known && lineup.some((p) => p.id === known.id)) throw new UserError('subAlreadyIn', { name: known.name })
  if (!(await ctx.store.canEdit(actor, detail.event.id))) throw new UserError('forbidden')

  // Si ya jugó antes en este evento se reutiliza; si no, se añade como sustituto
  const incoming = known ?? { id: await ctx.store.addPlayer(actor, detail.event.id, entry), name }
  const newLineup = lineup.map((p, i) => (i === slot ? incoming : p))
  await ctx.store.setLineup(requireChannel(ctx), newLineup.map((p) => p.id))
  return reply({
    content: msg(ctx.lang, 'subDone', { out: lineup[slot].name, in: incoming.name }),
    embeds: [boardFor(ctx, detail, newLineup)],
  })
}

// --- /stats, /track y /compare (las ve todo el canal; en MD con el bot, solo quien escribe) -------------------------------------------------------------------
/** Perfil de MKW Hub de la persona elegida en una opción de usuario de Discord */
async function profileOfOption(ctx: Ctx, opts: Record<string, unknown>, key: string): Promise<{ profileId: string; name: string } | null> {
  const picked = str(opts[key])
  if (!picked) return null
  const profileId = await ctx.store.profileForDiscord(picked)
  const user = ctx.i.data?.resolved?.users?.[picked]
  const display = user?.global_name || user?.username || `<@${picked}>`
  if (!profileId) throw new UserError('playerNotLinked', { name: display })
  return { profileId, name: await ctx.store.profileName(profileId).catch(() => display) }
}

/** Quien pide las stats (siempre vinculado) o, con la opción player, otra persona */
async function subjectOf(ctx: Ctx, opts: Record<string, unknown>): Promise<{ profileId: string; name: string }> {
  const other = await profileOfOption(ctx, opts, 'player')
  if (other) return other
  const profileId = await requireActor(ctx)
  return { profileId, name: await ctx.store.profileName(profileId).catch(() => ctx.i.member?.user.username ?? ctx.i.user?.username ?? '') }
}

/** Jugador del Lounge de quien escribe o de la persona elegida en `player`: NO hace falta estar en MKW Hub, solo tener cuenta en el Lounge */
async function loungeSubjectOf(ctx: Ctx, opts: Record<string, unknown>): Promise<{ loungeId: number; name: string }> {
  const picked = str(opts.player)
  const id = picked ?? discordUserId(ctx.i)
  const user = picked ? ctx.i.data?.resolved?.users?.[picked] : (ctx.i.member?.user ?? ctx.i.user)
  const display = user?.global_name || user?.username || (id ? `<@${id}>` : '?')
  const found = id ? await ctx.store.loungePlayer(id) : null
  if (!found) throw new UserError('noLounge', { name: display })
  return found
}

async function showStats(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  // Por defecto, las estadísticas del Lounge (MMR, media, P.avg…); con mode=tracks, las de las pistas
  if (opts.mode !== 'tracks') {
    const subject = await loungeSubjectOf(ctx, opts)
    // Recién creada la ficha aún no hay datos: la primera tarjeta los descarga al dibujarse
    const lounge = (await ctx.store.lounge(subject.loungeId)) ?? { name: subject.name, season: 0, mmr: null, maxMmr: null, overallRank: null, totalPlayers: null, rankName: null, changes: [] }
    const embed = loungeEmbed(lounge, {
      loungeId: subject.loungeId,
      season: int(opts.season),
      design: str(opts.design),
      // La tarjeta del Lounge va siempre en inglés (el idioma de la comunidad del Lounge), aunque el Discord de quien escribe esté en español
      lang: 'en',
      siteUrl: ctx.siteUrl,
      version: String(Math.floor(Date.now() / 60_000)),
    })
    if (!embed) throw new UserError('loungeNoTables', { name: lounge.name })
    return reply({ embeds: [embed] })
  }
  const subject = await subjectOf(ctx, opts)
  // Pistas: tarjeta con las mismas cifras que la web y las mejores / peores pistas (cuántas y cuáles, a elegir)
  const show = parseTracksShow(str(opts.show))
  if (!show) throw new UserError('badShow')
  const filter = asFilter(opts.type)
  const analytics = computePlayerAnalytics(await ctx.store.timeline(subject.profileId), filter)
  if (!analytics) throw new UserError('noStats', { name: subject.name })
  return reply({
    embeds: [
      tracksEmbed(analytics, {
        profileId: subject.profileId,
        name: subject.name,
        filter,
        count: int(opts.count),
        show,
        design: str(opts.design),
        lang: ctx.lang,
        siteUrl: ctx.siteUrl,
        version: String(Math.floor(Date.now() / 60_000)),
      }),
    ],
  })
}

// --- /register -----------------------------------------------------------------------------------
/** Dice si la cuenta de Discord ya está unida a una de MKW Hub y, si no, cómo unirla (hay que entrar una vez en la web con Discord) */
async function register(ctx: Ctx): Promise<InteractionResponse> {
  const id = discordUserId(ctx.i)
  const actor = id ? await ctx.store.profileForDiscord(id) : null
  const name = actor ? await ctx.store.profileName(actor).catch(() => '') : ''
  const embed: Embed = {
    title: msg(ctx.lang, 'registerTitle'),
    description: actor ? msg(ctx.lang, 'registerLinked', { name: name || '?' }) : msg(ctx.lang, 'registerHow', { site: ctx.siteUrl }),
    url: ctx.siteUrl,
    color: actor ? 0x2fd07a : 0xffd500,
  }
  const button = { type: 1 as const, components: [{ type: 2 as const, style: 5, label: msg(ctx.lang, 'registerButton'), url: ctx.siteUrl }] }
  return reply({ embeds: [embed], components: [button] }, true)
}

/** /last: las últimas mesas del Lounge (de su API, no hace falta haberlas apuntado en la web), como tarjeta. Lo de wars y eventos sin verificar llegará con otros parámetros. */
async function showLast(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const subject = await loungeSubjectOf(ctx, opts)
  // Sin tope: se enseñan tantas como pida (y como tenga)
  const count = Math.max(1, int(opts.count) ?? DEFAULT_LAST)
  const summary = await ctx.store.lastLoungeEvents(subject.loungeId, count)
  // Ficha recién creada (aún sin datos): la tarjeta los descarga al dibujarse
  const fresh = summary.events.length === 0 && summary.total === 0
  if (summary.events.length === 0 && !fresh) throw new UserError('noLastEvents', { name: summary.name || subject.name })
  return reply({
    embeds: [lastEmbed({ ...summary, name: summary.name || subject.name }, { loungeId: subject.loungeId, count, design: str(opts.design), lang: 'en', siteUrl: ctx.siteUrl, version: String(Math.floor(Date.now() / 60_000)) })],
  })
}

/** /last_list: gráfica de MMR y tabla de los últimos eventos del Lounge (hasta 15) */
async function showLastList(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const subject = await loungeSubjectOf(ctx, opts)
  const count = Math.min(MAX_LAST_LIST, Math.max(1, int(opts.count) ?? DEFAULT_LAST))
  const summary = await ctx.store.lastLoungeEvents(subject.loungeId, count)
  const fresh = summary.events.length === 0 && summary.total === 0
  if (summary.events.length === 0 && !fresh) throw new UserError('noLastEvents', { name: summary.name || subject.name })
  return reply({
    embeds: [lastListEmbed({ ...summary, name: summary.name || subject.name }, { loungeId: subject.loungeId, count, design: str(opts.design), lang: 'en', siteUrl: ctx.siteUrl, version: String(Math.floor(Date.now() / 60_000)) })],
  })
}

/** /show_ach: progreso en un logro o insignia (por defecto, el de mayor nivel que esté más cerca del siguiente) */
async function showAch(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const subject = await subjectOf(ctx, opts)
  // Los logros y las insignias solo cuentan eventos verificados, igual que en la web
  const entries = achEntries((await ctx.store.timeline(subject.profileId)).filter((r) => r.verified))
  const wanted = str(opts.achievement)?.trim()
  const entry = wanted ? findEntry(entries, wanted, ctx.lang) : defaultEntry(entries)
  if (!entry) throw new UserError('unknownAch', { name: wanted ?? '' })
  return reply({ embeds: [achEmbed(ctx.lang, subject.name, entry, ctx.siteUrl)] })
}

async function showTrack(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const track = findTrack(str(opts.track))
  if (!track) throw new UserError('unknownTrack', { track: str(opts.track) ?? '' })
  const subject = await subjectOf(ctx, opts)
  const filter = asFilter(opts.type)
  const rows = selectTimeline(await ctx.store.timeline(subject.profileId), filter)
  if (!rows.some((r) => r.trackId === track.id && !r.section)) {
    throw new UserError('noTrackData', { name: subject.name, track: `${track.abbr} · ${track.name}` })
  }
  return reply({ embeds: [trackEmbed(subject.name, track.id, rows, ctx.lang, ctx.siteUrl, filter)] })
}

/** /compare mode:lounge: en los eventos en los que estáis los dos y, si no hay ninguno, en general; events = solo los últimos N. No hace falta estar en MKW Hub, solo tener cuenta en el Lounge. */
async function showLoungeCompare(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const [me, other] = await Promise.all([loungeSubjectOf(ctx, {}), loungeSubjectOf(ctx, opts)])
  if (me.loungeId === other.loungeId) throw new UserError('compareSelf')
  const [a, b] = await Promise.all([ctx.store.lounge(me.loungeId), ctx.store.lounge(other.loungeId)])
  const relation: Relation = opts.relation === 'team' || opts.relation === 'opponents' ? opts.relation : 'both'
  const model =
    a && b
      ? loungeCompareModel({ name: a.name || me.name, summary: a, id: me.loungeId }, { name: b.name || other.name, summary: b, id: other.loungeId }, ctx.lang, int(opts.events), relation)
      : null
  // Quien aún no tiene la ficha descargada la tendrá en cuanto alguien pida su /stats o /last
  if (!model && a && b && relation !== 'both' && a.changes.length > 0 && b.changes.length > 0) throw new UserError('loungeNoShared', { a: a.name || me.name, b: b.name || other.name })
  if (!model) throw new UserError('loungeNoTables', { name: !a || a.changes.length === 0 ? me.name : other.name })
  const embed = loungeCompareEmbed(model, {
    aId: me.loungeId,
    bId: other.loungeId,
    events: int(opts.events),
    relation,
    design: str(opts.design),
    lang: ctx.lang,
    siteUrl: ctx.siteUrl,
    version: String(Math.floor(Date.now() / 60_000)),
  })
  return reply({ embeds: [embed] })
}

async function showCompare(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  if (opts.mode === 'lounge') return await showLoungeCompare(ctx, opts)
  const me = await requireActor(ctx)
  const other = await profileOfOption(ctx, opts, 'player')
  if (!other || other.profileId === me) throw new UserError('compareSelf')
  const filter = asFilter(opts.type)
  const last = int(opts.events)
  const [mine, theirs, myName] = await Promise.all([
    ctx.store.timeline(me),
    ctx.store.timeline(other.profileId),
    ctx.store.profileName(me).catch(() => ctx.i.member?.user.username ?? ctx.i.user?.username ?? ''),
  ])
  const a = selectTimeline(mine, filter, last)
  const b = selectTimeline(theirs, filter, last)
  if (a.length === 0) throw new UserError('noStats', { name: myName })
  if (b.length === 0) throw new UserError('noStats', { name: other.name })
  const model = trackCompareModel({ name: myName, rows: a }, { name: other.name, rows: b }, ctx.lang, filter, last)
  return reply({
    embeds: [compareEmbed(model, { aId: me, bId: other.profileId, filter, events: last, design: str(opts.design), lang: ctx.lang, siteUrl: ctx.siteUrl, version: String(Math.floor(Date.now() / 60_000)) })],
  })
}

// --- Contrarreloj: /time, /display_time, /display_all_times y /delete_time ---------------------------
const modeOpts = (opts: Record<string, unknown>): TtMode => ({ flap: opts.flap === true, nita: opts.nita === true })

function requireTrack(opts: Record<string, unknown>) {
  const track = findTrack(str(opts.track))
  if (!track) throw new UserError('unknownTrack', { track: str(opts.track) ?? '' })
  return track
}

/** Equipo elegido en el buscador (team:<id>) o escrito: el único cuyo tag o nombre coincide */
async function teamOfOption(ctx: Ctx, opts: Record<string, unknown>): Promise<TeamRef | null> {
  const raw = str(opts.team)?.trim()
  if (!raw) return null
  const byId = /^team:(\d+)$/.exec(raw)
  if (byId) {
    const team = await ctx.store.teamById(Number(byId[1]))
    if (team) return team
  }
  const wanted = normalize(raw)
  const found = await ctx.store.searchTeams(raw)
  const exact = found.filter((t) => normalize(t.tag) === wanted || normalize(t.name) === wanted)
  const pick = exact.length === 1 ? exact[0] : exact.length === 0 && found.length === 1 ? found[0] : null
  if (!pick) throw new UserError('teamNotFound')
  return pick
}

const teamLabel = (t: TeamRef) => (t.name && t.name.toLowerCase() !== t.tag.toLowerCase() ? `${t.tag} · ${t.name}` : t.tag)

/** Persona de los comandos de contrarreloj (quien escribe o la elegida en `player`): NO hace falta estar en MKW Hub */
async function timeSubjectOf(ctx: Ctx, opts: Record<string, unknown>): Promise<{ discordId: string; profileId: string | null; name: string }> {
  const picked = str(opts.player)
  const id = picked ?? discordUserId(ctx.i)
  if (!id) throw new UserError('noChannel')
  const user = picked ? ctx.i.data?.resolved?.users?.[picked] : (ctx.i.member?.user ?? ctx.i.user)
  const display = user?.global_name || user?.username || `<@${id}>`
  const profileId = await ctx.store.profileForDiscord(id)
  return { discordId: id, profileId, name: profileId ? await ctx.store.profileName(profileId).catch(() => display) : display }
}

async function setTime(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const me = await timeSubjectOf(ctx, {})
  const track = requireTrack(opts)
  const raw = str(opts.time) ?? ''
  const timeMs = parseTime(raw)
  if (timeMs === null) throw new UserError('timeBad', { time: raw })
  if (timeMs < 1000 || timeMs > 3_600_000) throw new UserError('timeRange')
  const proof = str(opts.proof)?.trim() || null
  if (proof && !/^https:\/\//i.test(proof)) throw new UserError('timeBadProof')

  const mode = modeOpts(opts)
  const old = await ctx.store.setTime(me.discordId, me.name, { trackId: track.id, category: categoryOf(mode), nita: mode.nita, timeMs, proofUrl: proof })
  const vars = { track: trackLabel(track.id), mode: modeLabel(ctx.lang, mode), time: clock(timeMs), old: old === null ? '' : clock(old) }
  const who = me.name
  const row: TimeRow = { trackId: track.id, timeMs, playerName: who, profileId: me.profileId }
  return reply({ content: msg(ctx.lang, old === null ? 'timeSaved' : 'timeReplaced', vars), embeds: [playerTimeEmbed(ctx.siteUrl, who, track.id, mode, row)] })
}

async function showTime(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const track = requireTrack(opts)
  const mode = modeOpts(opts)
  const team = await teamOfOption(ctx, opts)
  const vars = { track: trackLabel(track.id), mode: modeLabel(ctx.lang, mode) }
  if (team) {
    const rows = await ctx.store.teamTimes(team.id, categoryOf(mode), mode.nita, track.id)
    if (rows.length === 0) throw new UserError('timeNone', { ...vars, name: teamLabel(team) })
    return reply({ embeds: [teamTimeEmbed(ctx.siteUrl, teamLabel(team), track.id, mode, rows)] })
  }
  const subject = await timeSubjectOf(ctx, opts)
  const rows = await ctx.store.timesOf(subject, categoryOf(mode), mode.nita, track.id)
  const best = rows.reduce<TimeRow | null>((b, r) => (!b || r.timeMs < b.timeMs ? r : b), null)
  if (!best) throw new UserError('timeNone', { ...vars, name: subject.name })
  return reply({ embeds: [playerTimeEmbed(ctx.siteUrl, subject.name, track.id, mode, best)] })
}

async function showAllTimes(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const mode = modeOpts(opts)
  const team = await teamOfOption(ctx, opts)
  if (team) {
    const rows = await ctx.store.teamTimes(team.id, categoryOf(mode), mode.nita)
    if (rows.length === 0) throw new UserError('timeNoneAny', { name: teamLabel(team), mode: modeLabel(ctx.lang, mode) })
    return reply({ embeds: [allTimesEmbed(ctx.lang, teamLabel(team), mode, rows, true)] })
  }
  const subject = await timeSubjectOf(ctx, opts)
  const rows = await ctx.store.timesOf(subject, categoryOf(mode), mode.nita)
  if (rows.length === 0) throw new UserError('timeNoneAny', { name: subject.name, mode: modeLabel(ctx.lang, mode) })
  return reply({ embeds: [allTimesEmbed(ctx.lang, subject.name, mode, rows, false)] })
}

async function removeTime(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const me = await timeSubjectOf(ctx, {})
  const track = requireTrack(opts)
  const mode = modeOpts(opts)
  const vars = { track: trackLabel(track.id), mode: modeLabel(ctx.lang, mode) }
  const picked = str(opts.player)
  // Los tiempos propios los borra cualquiera; los de otra persona (por ser falsos, por ejemplo), solo quien tenga permisos (lo comprueba la base de datos)
  if (picked && picked !== me.discordId) {
    const actor = await requireActor(ctx)
    const target = await timeSubjectOf(ctx, opts)
    const gone = await ctx.store.modDeleteTime(actor, picked, track.id, categoryOf(mode), mode.nita)
    if (gone === null) throw new UserError('timeNothingToDeleteOther', { ...vars, name: target.name })
    return reply({ content: msg(ctx.lang, 'timeDeletedOther', { ...vars, name: target.name, old: clock(gone) }) })
  }
  const old = await ctx.store.deleteTime(me.discordId, track.id, categoryOf(mode), mode.nita)
  if (old === null) throw new UserError('timeNothingToDelete', vars)
  return reply({ content: msg(ctx.lang, 'timeDeleted', { ...vars, old: clock(old) }) })
}

// --- /table ---------------------------------------------------------------------------------------
type ResolvedTeam = { id?: number; tag: string; name: string; logoUrl: string | null }

const fromTeamRef = (t: TeamRef): ResolvedTeam => ({ id: t.id, tag: t.tag, name: t.name, logoUrl: t.logoUrl ?? null })

/**
 * Equipo de la web a partir de lo escrito: el elegido en el autocompletado (team:<id>), o el único equipo cuyo tag o nombre
 * coincide. Si no es ninguno, se usa el texto tal cual como tag (equipo o sub-equipo sin registrar).
 */
async function resolveTeam(ctx: Ctx, raw: string | undefined): Promise<ResolvedTeam | null> {
  const text = raw?.trim()
  if (!text) return null
  const byId = /^team:(\d+)$/.exec(text)
  if (byId) {
    const team = await ctx.store.teamById(Number(byId[1]))
    if (team) return fromTeamRef(team)
  }
  const wanted = normalize(text)
  const found = await ctx.store.searchTeams(text)
  const exact = found.filter((t) => normalize(t.tag) === wanted || normalize(t.name) === wanted)
  const pick = exact.length === 1 ? exact[0] : exact.length === 0 && found.length === 1 ? found[0] : null
  return pick ? fromTeamRef(pick) : { tag: text.slice(0, 12), name: '', logoUrl: null }
}

/** Para llevar un equipo en el custom_id de la ventana: «#id» si está en la web, «=texto» si es un tag libre */
const teamKey = (t: ResolvedTeam) => (t.id !== undefined ? `#${t.id}` : `=${t.tag.replace(/\|/g, '')}`.slice(0, 20))

/** /table team_1 team_2: los equipos se eligen con el buscador (obligatorios) y se abre la ventana con el resto de la plantilla; la tabla se genera al enviarla (onTableModal) */
async function makeTable(ctx: Ctx, opts: Record<string, unknown>): Promise<InteractionResponse> {
  const [home, away] = await Promise.all([resolveTeam(ctx, str(opts.team_1)), resolveTeam(ctx, str(opts.team_2))])
  if (!home || !away) throw new UserError('tableNeedsTeam')
  const field = (custom_id: string, label: string, required: boolean, max_length: number, placeholder: string) => ({
    type: 1 as const,
    components: [{ type: 4 as const, custom_id, label: label.slice(0, 45), style: 2 as const, required, max_length, placeholder }],
  })
  // Los ejemplos van de placeholder: salen en gris y desaparecen solos al escribir encima
  const players = 'Peckmat 85\nBob 70\nCarl 15+12+10\n…'
  return {
    type: ResponseType.Modal,
    data: {
      custom_id: `table|${teamKey(home)}|${teamKey(away)}`,
      title: `${home.tag} vs ${away.tag}`.slice(0, 45),
      components: [
        field('options', msg(ctx.lang, 'modalOptions'), false, 400, msg(ctx.lang, 'modalOptionsHint')),
        field('homePlayers', msg(ctx.lang, 'modalPlayersOf', { team: home.tag }), false, 1000, players),
        field('awayPlayers', msg(ctx.lang, 'modalPlayersOf', { team: away.tag }), false, 1000, players),
      ],
    },
  }
}

type TableParts = {
  title: string
  design: string | undefined
  background?: string
  home: ResolvedTeam
  away: ResolvedTeam
  homePlayers: TableTeamInput['players']
  awayPlayers: TableTeamInput['players']
}

function tableReply(ctx: Ctx, t: TableParts): InteractionResponse {
  const teamInput = (team: ResolvedTeam, players: TableTeamInput['players']): TableTeamInput => ({ ...team, players })
  const embed = tableEmbed({ title: t.title, home: teamInput(t.home, t.homePlayers), away: teamInput(t.away, t.awayPlayers), design: t.design, background: t.background }, ctx.lang, ctx.siteUrl)
  if (isParseError(embed)) throw new UserError(embed.error, embed.vars)
  // Botón para abrir la misma tabla en el editor de la web y retocarla
  const components = embed.url ? [{ type: 1 as const, components: [{ type: 2 as const, style: 5, label: msg(ctx.lang, 'tableLink'), url: embed.url }] }] : undefined
  return reply({ embeds: [embed], components })
}

/** Ventana de /table enviada: recupera los dos equipos del custom_id y monta la tabla con lo escrito */
async function onTableModal(ctx: Ctx): Promise<InteractionResponse> {
  const [, homeKey = '', awayKey = ''] = (ctx.i.data?.custom_id ?? '').split('|')
  const values = new Map((ctx.i.data?.components ?? []).flatMap((r) => r.components ?? []).map((c) => [c.custom_id, c.value ?? '']))
  const team = async (key: string): Promise<ResolvedTeam | null> => {
    if (key.startsWith('#')) {
      const found = await ctx.store.teamById(Number(key.slice(1)))
      return found ? fromTeamRef(found) : null
    }
    return key.length > 1 ? { tag: key.slice(1), name: '', logoUrl: null } : null
  }
  const [home, away] = await Promise.all([team(homeKey), team(awayKey)])
  if (!home || !away) throw new UserError('tableNeedsTeam')
  const homePlayers = parseTablePlayers(values.get('homePlayers'))
  if (isParseError(homePlayers)) throw new UserError(homePlayers.error, homePlayers.vars)
  const awayPlayers = parseTablePlayers(values.get('awayPlayers'))
  if (isParseError(awayPlayers)) throw new UserError(awayPlayers.error, awayPlayers.vars)
  if (homePlayers.length + awayPlayers.length === 0) throw new UserError('tableNoPlayers')
  return tableReply(ctx, { ...parseTableExtras(values.get('options')), home, away, homePlayers, awayPlayers })
}

// --- Autocompletado -----------------------------------------------------------------------------
async function autocomplete(ctx: Ctx): Promise<InteractionResponse> {
  const all = [...(ctx.i.data?.options ?? []), ...(ctx.i.data?.options ?? []).flatMap((o) => o.options ?? [])]
  const focused = all.find((o) => o.focused)
  let choices: { name: string; value: string }[] = []
  const teamField =
    (ctx.i.data?.name === 'table' && (focused?.name === 'team_1' || focused?.name === 'team_2')) ||
    (ctx.i.data?.name === 'event' && focused?.name === 'opponent') ||
    ((ctx.i.data?.name === 'display_time' || ctx.i.data?.name === 'display_all_times') && focused?.name === 'team')
  if (focused && teamField) {
    try {
      const q = (str(focused.value) ?? '').trim()
      let teams: TeamRef[] = []
      if (q) teams = await ctx.store.searchTeams(q)
      else {
        // Sin escribir nada: los equipos de quien escribe
        const id = discordUserId(ctx.i)
        const actor = id ? await ctx.store.profileForDiscord(id) : null
        teams = actor ? await ctx.store.teamsOf(actor) : []
      }
      choices = teams.map((t) => ({ name: `${t.name} [${t.tag}]`.slice(0, 100), value: `team:${t.id}` }))
    } catch {
      choices = []
    }
  }
  if (focused?.name === 'track') choices = trackChoices(str(focused.value))
  if (focused?.name === 'achievement') choices = achChoices(ctx.lang, str(focused.value) ?? '')
  if (focused?.name === 'show' && ctx.i.data?.name === 'stats') {
    const q = (str(focused.value) ?? '').trim().toLowerCase()
    choices = [
      { name: 'Best and worst', value: 'both' },
      { name: 'Best', value: 'best' },
      { name: 'Worst', value: 'worst' },
    ].filter((c) => !q || c.value.startsWith(q))
    // Un rango bien escrito (8-16) se ofrece tal cual
    const range = parseTracksShow(q)
    if (range?.mode === 'range') choices = [{ name: `Tracks #${range.from}-#${range.to}`, value: `${range.from}-${range.to}` }]
  }
  if (focused?.name === 'positions' && (ctx.i.data?.name === 'race' || ctx.i.data?.name === 'fix') && ctx.i.channel_id) {
    try {
      const { active, detail } = await requireEvent(ctx, false)
      if (detail.event.kind === 'war') choices = positionChoices(str(focused.value), lineupPlayers(active.lineup, detail.players), detail.event.opponent_players ?? [])
    } catch {
      choices = []
    }
  }
  if (focused?.name === 'out' && ctx.i.channel_id) {
    try {
      const { active, detail } = await requireEvent(ctx, false)
      const q = (str(focused.value) ?? '').toLowerCase()
      choices = lineupPlayers(active.lineup, detail.players)
        .filter((p) => p.name.toLowerCase().includes(q))
        .map((p) => ({ name: p.name, value: p.name }))
    } catch {
      choices = []
    }
  }
  return { type: ResponseType.AutocompleteResult, data: { choices: choices.slice(0, 25) } }
}

/** Punto de entrada: interacción verificada → respuesta para Discord. Nunca lanza. */
export async function handleInteraction(i: Interaction, store: BotStore, options: BotOptions): Promise<InteractionResponse> {
  const ctx: Ctx = { i, store, lang: options.lang ?? 'en', siteUrl: options.siteUrl }
  try {
    switch (i.type) {
      case InteractionType.Ping:
        return { type: ResponseType.Pong }
      case InteractionType.Autocomplete:
        return await autocomplete(ctx)
      case InteractionType.MessageComponent:
        return await onButton(ctx)
      case InteractionType.ModalSubmit:
        return (ctx.i.data?.custom_id ?? '').startsWith('table|') ? await onTableModal(ctx) : (() => { throw new UserError('unknownCommand') })()
      case InteractionType.ApplicationCommand:
        break
      default:
        throw new UserError('unknownCommand')
    }

    const name = i.data?.name
    const top = i.data?.options ?? []
    if (name === 'help') return reply({ embeds: [helpEmbed(ctx.lang, ctx.siteUrl)] })
    if (name === 'register') return await register(ctx)
    if (name === 'stats') return await showStats(ctx, optionsOf(top))
    if (name === 'last') return await showLast(ctx, optionsOf(top))
    if (name === 'last_list') return await showLastList(ctx, optionsOf(top))
    if (name === 'track') return await showTrack(ctx, optionsOf(top))
    if (name === 'compare') return await showCompare(ctx, optionsOf(top))
    if (name === 'table') return await makeTable(ctx, optionsOf(top))
    if (name === 'time') return await setTime(ctx, optionsOf(top))
    if (name === 'show_ach') return await showAch(ctx, optionsOf(top))
    if (name === 'display_time') return await showTime(ctx, optionsOf(top))
    if (name === 'display_all_times') return await showAllTimes(ctx, optionsOf(top))
    if (name === 'delete_time') return await removeTime(ctx, optionsOf(top))
    if (name === 'event') {
      const sub = top[0]
      if (sub?.name === 'start') return await startEvent(ctx, optionsOf(sub.options))
      if (sub?.name === 'show') return await showEvent(ctx)
      if (sub?.name === 'finish') return await askFinish(ctx)
    }
    if (name === 'delete') {
      const sub = top[0]
      if (sub?.name === 'race') return await askDeleteRace(ctx, optionsOf(sub.options))
      if (sub?.name === 'event') return await askDeleteEvent(ctx)
    }
    if (name === 'race') return await saveRace(ctx, optionsOf(top), false)
    if (name === 'fix') return await saveRace(ctx, optionsOf(top), true)
    if (name === 'sub') return await substitute(ctx, optionsOf(top))
    throw new UserError('unknownCommand')
  } catch (error) {
    if (!(error instanceof UserError)) console.error('discord bot:', error)
    if (i.type === InteractionType.Autocomplete) return { type: ResponseType.AutocompleteResult, data: { choices: [] } }
    return reply({ content: errorText(ctx.lang, error) }, true)
  }
}
