/**
 * Sincronización con el Lounge de MKCentral (servidor): descarga la cuenta y el historial de MMR de un usuario a partir de su
 * Discord ID y verifica sus eventos. Lo usan las funciones de Vercel (api/lounge.ts); el navegador no puede llamar al Lounge
 * directamente. Los imports llevan .js porque Vercel compila cada archivo por separado como ESM.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  eventScore,
  findTableForChange,
  LOUNGE_API,
  LOUNGE_GAME,
  LOUNGE_RACES,
  matchLoungeEvents,
  matchWars,
  parseChanges,
  partnerMmrBefore,
  placeInTable,
  TABLE_LAG_MS,
  ZONE_SLACK_MS,
  type LoungeChange,
  type LoungeTable,
  type RawChange,
} from './lounge.js'
import { POINTS } from './scoring.js'

const HEADERS = { 'User-Agent': 'MKW Hub (https://mkw-hub.vercel.app)', Accept: 'application/json' }
const TIMEOUT_MS = 15_000
/** Más allá de esta temporada la API responde 400 */
const MAX_SEASON = 12
const CHUNK = 500
const BOARD_PAGE = 100
const WAR_LOOKBACK_MS = 8 * 24 * 3_600_000

type Json = Record<string, unknown>

/** GET a la API del Lounge. null si no existe (404) o la temporada no es válida (400); lanza en otros fallos */
async function loungeGet<T = Json>(path: string, timeoutMs = TIMEOUT_MS): Promise<T | null> {
  const res = await fetch(LOUNGE_API + path, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) })
  if (res.status === 404 || res.status === 400) return null
  if (!res.ok) throw new Error(`Lounge respondió ${res.status}`)
  return (await res.json()) as T
}

type PlayerDetails = {
  playerId: number
  name: string
  mkcId?: number
  countryCode?: string
  season: number
  mmr?: number
  maxMmr?: number
  overallRank?: number
  eventsPlayed?: number
  winRate?: number
  averageScore?: number
  noSQAverageScore?: number
  partnerAverage?: number
  largestGain?: number
  rank?: string
  mmrChanges?: RawChange[]
}

export type LoungeSyncResult =
  | { ok: true; linked: false; verified: { lounge: number; wars: number } }
  | { ok: true; linked: true; name: string; changes: number; verified: { lounge: number; wars: number } }

/** Dónde se guardan los datos del Lounge de un jugador: las tablas de la web (por perfil) o la caché pública del bot (por id del Lounge) */
type LoungeTarget = { players: string; changes: string; keyCol: 'profile_id' | 'lounge_id'; key: string | number; extra: Record<string, unknown> }
const webTarget = (profileId: string): LoungeTarget => ({ players: 'lounge_players', changes: 'lounge_changes', keyCol: 'profile_id', key: profileId, extra: {} })
const cacheTarget = (loungeId: number, discordId: string | null): LoungeTarget => ({
  players: 'lounge_cache_players',
  changes: 'lounge_cache_changes',
  keyCol: 'lounge_id',
  key: loungeId,
  extra: discordId ? { discord_id: discordId } : {},
})

/** Cuenta del Lounge ligada a un Discord ID (null si ese Discord no está registrado) */
async function findPlayer(discordId: string, timeoutMs?: number): Promise<{ playerId: number; name: string } | null> {
  const p = await loungeGet<{ playerId?: number; id?: number; name: string }>(
    `player?discordId=${encodeURIComponent(discordId)}&game=${LOUNGE_GAME}`,
    timeoutMs,
  )
  const id = p?.playerId ?? p?.id
  return p && id ? { playerId: id, name: p.name } : null
}

type BoardPage = { totalPlayers?: number; data?: { overallRank: number }[] }

/**
 * Puesto de un jugador entre los de su país. La API ordena por puesto global y filtra por país, pero solo da páginas de 100
 * (parámetro skip): se busca por bisección la página donde cae su puesto global.
 */
async function countryPosition(country: string, season: number, overallRank: number): Promise<{ rank: number; total: number } | null> {
  const page = (n: number) =>
    loungeGet<BoardPage>(`player/leaderboard?game=${LOUNGE_GAME}&season=${season}&pageSize=${BOARD_PAGE}&skip=${n * BOARD_PAGE}&country=${country}`)
  const first = await page(0)
  const total = first?.totalPlayers ?? 0
  if (!first?.data?.length || total === 0) return null
  let lo = 0
  let hi = Math.ceil(total / BOARD_PAGE) - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    const p = await page(mid)
    const firstRank = p?.data?.[0]?.overallRank
    if (firstRank === undefined) hi = mid - 1
    else if (firstRank <= overallRank) lo = mid
    else hi = mid - 1
  }
  const p = lo === 0 ? first : await page(lo)
  const idx = p?.data?.findIndex((x) => x.overallRank === overallRank) ?? -1
  return idx < 0 ? null : { rank: lo * BOARD_PAGE + idx + 1, total }
}

/** Descarga la cuenta y el historial de MMR de todas las temporadas, y los guarda */
async function syncAccount(admin: SupabaseClient, target: LoungeTarget, found: { playerId: number; name: string }, quick = false): Promise<LoungeChange[]> {
  const seasons: PlayerDetails[] = []
  for (let season = 1; season <= MAX_SEASON; season++) {
    const d = await loungeGet<PlayerDetails>(`player/details?name=${encodeURIComponent(found.name)}&game=${LOUNGE_GAME}&season=${season}`)
    if (!d) {
      if (season > 1) break
      continue
    }
    seasons.push({ ...d, season })
  }
  const current = seasons.at(-1)
  if (!current) throw new Error('El Lounge no devolvió ninguna temporada')

  const board = await loungeGet<{ totalPlayers?: number }>(`player/leaderboard?game=${LOUNGE_GAME}&season=${current.season}&pageSize=1`)
  // Una misma mesa no puede salir dos veces, pero el upsert falla si lo hace: se deduplica por (motivo, id)
  const national = current.countryCode && current.overallRank ? await countryPosition(current.countryCode, current.season, current.overallRank).catch(() => null) : null
  const changes = [...new Map(seasons.flatMap((s) => parseChanges(s.mmrChanges, s.season)).map((c) => [`${c.reason}|${c.changeId}`, c])).values()].sort(
    (a, b) => a.time.localeCompare(b.time) || a.changeId - b.changeId,
  )

  // El MMR de los compañeros se averigua aparte y tarda: lo que ya estaba guardado se conserva al volver a guardar el historial
  const { data: stored } = await admin.from(target.changes).select('change_id, reason, partner_mmrs, partner_names, player_place').eq(target.keyCol, target.key).limit(5000)
  const known = new Map((stored ?? []).map((r) => [`${r.reason}|${r.change_id}`, r as { partner_mmrs: (number | null)[]; partner_names: (string | null)[]; player_place: number | null }]))
  for (const c of changes) {
    const k = known.get(`${c.reason}|${c.changeId}`)
    if (k && k.partner_mmrs.length === c.partnerIds.length) c.partnerMmrs = k.partner_mmrs
    if (k && k.partner_names.length === c.partnerIds.length) c.partnerNames = k.partner_names
    if (k && k.player_place !== null && k.player_place !== undefined) c.place = k.player_place
  }

  const { error } = await admin.from(target.players).upsert({
    [target.keyCol]: target.key,
    ...target.extra,
    lounge_id: current.playerId,
    mkc_id: current.mkcId ?? null,
    name: current.name,
    country_code: current.countryCode ?? null,
    season: current.season,
    mmr: current.mmr ?? null,
    max_mmr: current.maxMmr ?? null,
    overall_rank: current.overallRank ?? null,
    total_players: board?.totalPlayers ?? null,
    country_rank: national?.rank ?? null,
    country_total: national?.total ?? null,
    events_played: current.eventsPlayed ?? null,
    win_rate: current.winRate ?? null,
    average_score: current.averageScore ?? null,
    no_sq_average_score: current.noSQAverageScore ?? null,
    partner_average: current.partnerAverage ?? null,
    largest_gain: current.largestGain ?? null,
    rank_name: current.rank ?? null,
    seasons: seasons
      .filter((s) => (s.eventsPlayed ?? 0) > 0)
      .map((s) => ({
        season: s.season,
        mmr: s.mmr ?? null,
        maxMmr: s.maxMmr ?? null,
        overallRank: s.overallRank ?? null,
        eventsPlayed: s.eventsPlayed ?? null,
        winRate: s.winRate ?? null,
        averageScore: s.averageScore ?? null,
      })),
    synced_at: new Date().toISOString(),
  })
  if (error) throw new Error(error.message)

  for (let i = 0; i < changes.length; i += CHUNK) {
    const rows = changes.slice(i, i + CHUNK).map((c) => ({
      [target.keyCol]: target.key,
      change_id: c.changeId,
      season: c.season,
      time: c.time,
      new_mmr: c.newMmr,
      delta: c.delta,
      reason: c.reason,
      score: c.score,
      partner_scores: c.partnerScores,
      partner_ids: c.partnerIds,
      partner_mmrs: c.partnerMmrs,
      partner_names: c.partnerNames,
      rank: c.rank,
      tier: c.tier,
      num_teams: c.numTeams,
      num_players: c.numPlayers,
      player_place: c.place ?? null,
    }))
    const { error: e } = await admin.from(target.changes).upsert(rows, { onConflict: `${target.keyCol},reason,change_id` })
    if (e) throw new Error(e.message)
  }
  // `quick` (primera vez desde la imagen): sin rellenar puestos ni MMR de compañeros, que lo harán las siguientes descargas
  if (!quick) {
    await fillPlaces(admin, target, changes).catch((err) => console.error('places', err))
    await fillPartnerMmrs(admin, target, changes).catch((err) => console.error('partner mmr', err))
  }
  return changes
}

type EventRow = {
  id: string
  kind: 'war' | 'lounge'
  created_at: string
  played_on: string | null
  lounge_change_id: number | null
  lounge_table_id: number | null
  vouched_by: string | null
}

type RaceRow = { race_no: number; missing_home: number; missing_away: number; race_results: { player_id: number; position: number }[] }
type PlayerRow = { id: number; event_id: string; profile_id: string | null }

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

/**
 * Verifica los eventos finalizados del usuario que aún no lo están:
 *  - Lounge: una mesa suya con la misma puntuación a la hora jugada.
 *  - War: una mesa SQ 6v6 donde uno de los equipos tiene las puntuaciones de sus 6 jugadores.
 * Devuelve cuántos eventos nuevos se han verificado.
 */
export async function verifyEvents(
  admin: SupabaseClient,
  profileId: string,
  changes: LoungeChange[],
  hasLounge: boolean,
): Promise<{ lounge: number; wars: number }> {
  const result = { lounge: 0, wars: 0 }
  const { data: mine, error: e1 } = await admin.from('event_players').select('event_id').eq('profile_id', profileId)
  if (e1) throw new Error(e1.message)
  const ids = [...new Set((mine ?? []).map((p) => p.event_id as string))]
  if (ids.length === 0) return result

  const events: EventRow[] = []
  for (const part of chunks(ids, 100)) {
    const { data, error } = await admin
      .from('events')
      .select('id, kind, created_at, played_on, lounge_change_id, lounge_table_id, vouched_by')
      .in('id', part)
      .eq('status', 'finished')
    if (error) throw new Error(error.message)
    events.push(...((data ?? []) as EventRow[]))
  }
  const pending = events.filter((e) => (e.kind === 'lounge' ? hasLounge && !e.lounge_change_id : !e.lounge_table_id && !e.vouched_by))
  if (pending.length === 0) return result

  const pendingIds = pending.map((e) => e.id)
  const races = new Map<string, RaceRow[]>()
  const players = new Map<string, PlayerRow[]>()
  for (const part of chunks(pendingIds, 50)) {
    const [r, p] = await Promise.all([
      admin.from('event_races').select('event_id, race_no, missing_home, missing_away, race_results(player_id, position)').in('event_id', part),
      admin.from('event_players').select('id, event_id, profile_id').in('event_id', part),
    ])
    if (r.error) throw new Error(r.error.message)
    if (p.error) throw new Error(p.error.message)
    for (const row of (r.data ?? []) as (RaceRow & { event_id: string })[]) races.set(row.event_id, [...(races.get(row.event_id) ?? []), row])
    for (const row of (p.data ?? []) as PlayerRow[]) players.set(row.event_id, [...(players.get(row.event_id) ?? []), row])
  }

  const now = new Date().toISOString()

  // Eventos Lounge: puntuación total del propio jugador
  const loungeCands = pending
    .filter((e) => e.kind === 'lounge')
    .flatMap((e) => {
      const me = players.get(e.id)?.find((p) => p.profile_id === profileId)
      const rs = [...(races.get(e.id) ?? [])].sort((a, b) => a.race_no - b.race_no)
      if (!me) return []
      const positions = rs.map((r) => r.race_results.find((x) => x.player_id === me.id)?.position)
      if (positions.length !== LOUNGE_RACES || positions.some((p) => p === undefined)) return []
      const score = eventScore(positions as number[])
      return score === null ? [] : [{ id: e.id, score, playedOn: e.played_on, createdAt: e.created_at }]
    })
  if (loungeCands.length) {
    const { data: taken } = await admin.from('events').select('lounge_change_id').not('lounge_change_id', 'is', null)
    const matches = matchLoungeEvents(
      loungeCands,
      changes,
      (taken ?? []).map((t) => t.lounge_change_id as number),
    )
    for (const [eventId, change] of matches) {
      const { error } = await admin.from('events').update({ lounge_change_id: change.changeId, lounge_tier: change.tier, verified_at: now }).eq('id', eventId).is('lounge_change_id', null)
      if (!error) result.lounge++
    }
  }

  // Wars: mesas SQ 6v6 del Lounge a esas horas
  const warCands = pending
    .filter((e) => e.kind === 'war')
    .flatMap((e) => {
      const rs = races.get(e.id) ?? []
      const roster = players.get(e.id) ?? []
      if (rs.length !== LOUNGE_RACES || roster.length !== 6) return []
      if (rs.some((r) => r.missing_home || r.missing_away || r.race_results.length !== 6)) return []
      const playerScores = roster.map((p) => rs.reduce((a, r) => a + (POINTS[(r.race_results.find((x) => x.player_id === p.id)?.position ?? 13) - 1] ?? 0), 0))
      return [{ id: e.id, playerScores, playedOn: e.played_on, createdAt: e.created_at }]
    })
  if (warCands.length) {
    const earliest = Math.min(...warCands.map((c) => Date.parse(c.playedOn ? `${c.playedOn}T00:00:00Z` : c.createdAt)))
    const from = new Date(Math.max(earliest - WAR_LOOKBACK_MS, Date.now() - 31 * 24 * 3_600_000) - ZONE_SLACK_MS - TABLE_LAG_MS).toISOString()
    const season = changes.at(-1)?.season
    const tables = await loungeGet<LoungeTable[]>(`table/list?game=${LOUNGE_GAME}${season ? `&season=${season}` : ''}&from=${encodeURIComponent(from)}`)
    const matches = matchWars(warCands, tables ?? [])
    for (const [eventId, table] of matches) {
      const { error } = await admin.from('events').update({ lounge_table_id: table.id, lounge_tier: table.tier, verified_at: now }).eq('id', eventId).is('lounge_table_id', null)
      if (!error) result.wars++
    }
  }
  return result
}

/** Solo se buscan las mesas de los últimos días: la lista del Lounge pesa mucho y no admite filtrar por jugador */
const TABLE_LINK_DAYS = 14

/**
 * Guarda la mesa del Lounge (para enseñar su imagen) de los eventos Lounge ya verificados que aún no la tienen: se busca la
 * mesa del jugador con la misma puntuación verificada a la hora del cambio de MMR.
 */
export async function linkTables(admin: SupabaseClient, profileId: string, playerId: number, changes: LoungeChange[]): Promise<number> {
  const { data: mine, error: e1 } = await admin.from('event_players').select('event_id').eq('profile_id', profileId)
  if (e1) throw new Error(e1.message)
  const ids = [...new Set((mine ?? []).map((p) => p.event_id as string))]
  const byChange = new Map(changes.filter((c) => c.reason === 'Table').map((c) => [c.changeId, c]))
  const limit = Date.now() - TABLE_LINK_DAYS * 24 * 3_600_000

  const todo: { id: string; change: LoungeChange }[] = []
  for (const part of chunks(ids, 100)) {
    const { data, error } = await admin
      .from('events')
      .select('id, lounge_change_id')
      .in('id', part)
      .eq('kind', 'lounge')
      .eq('status', 'finished')
      .is('lounge_table_id', null)
      .not('lounge_change_id', 'is', null)
    if (error) throw new Error(error.message)
    for (const e of data ?? []) {
      const change = byChange.get(e.lounge_change_id as number)
      if (change && Date.parse(change.time) >= limit) todo.push({ id: e.id as string, change })
    }
  }
  if (todo.length === 0) return 0

  const from = new Date(Math.min(...todo.map((x) => Date.parse(x.change.time))) - 2 * 3_600_000).toISOString()
  const season = changes.at(-1)?.season
  const tables = await loungeGet<LoungeTable[]>(`table/list?game=${LOUNGE_GAME}${season ? `&season=${season}` : ''}&from=${encodeURIComponent(from)}`)
  let linked = 0
  for (const { id, change } of todo) {
    const table = findTableForChange(change, playerId, tables ?? [])
    if (!table) continue
    const { error } = await admin.from('events').update({ lounge_table_id: table.id }).eq('id', id).is('lounge_table_id', null)
    if (!error) linked++
  }
  return linked
}

/** Minutos mínimos entre dos descargas del Lounge del mismo usuario */
export const LOUNGE_RESYNC_MS = 60_000

/** Sincroniza la cuenta del Lounge de un usuario (por su Discord ID verificado) y verifica sus eventos */
export async function syncLounge(admin: SupabaseClient, profileId: string, discordId: string): Promise<LoungeSyncResult> {
  const found = await findPlayer(discordId)
  if (!found) {
    // Sin cuenta en el Lounge solo se pueden verificar wars; las mesas guardadas de una cuenta anterior se quitan
    await admin.from('lounge_players').delete().eq('profile_id', profileId)
    await admin.from('lounge_changes').delete().eq('profile_id', profileId)
    return { ok: true, linked: false, verified: await verifyEvents(admin, profileId, [], false) }
  }
  const changes = await syncAccount(admin, webTarget(profileId), found)
  const verified = await verifyEvents(admin, profileId, changes, true)
  // La imagen de la mesa es un extra: si falla, la verificación ya hecha se conserva
  await linkTables(admin, profileId, found.playerId, changes).catch((err) => console.error('link tables', err))
  return { ok: true, linked: true, name: found.name, changes: changes.length, verified }
}

/** Eventos de los últimos días que se siguen buscando en el Lounge (más allá, se da por no verificable) */
const PENDING_DAYS = 30

/**
 * Reintenta la verificación de los eventos que quedaron pendientes (la mesa del Lounge tarda en verificarse y puede aparecer
 * después de subir el evento). Lo llama el cron diario. Procesa como mucho `maxUsers` creadores y para al llegar a `budgetMs`.
 */
export async function reverifyPending(
  admin: SupabaseClient,
  opts: { maxUsers?: number; budgetMs?: number } = {},
): Promise<{ users: number; lounge: number; wars: number; errors: number }> {
  const { maxUsers = 25, budgetMs = 40_000 } = opts
  const started = Date.now()
  const out = { users: 0, lounge: 0, wars: 0, errors: 0 }
  const since = new Date(Date.now() - PENDING_DAYS * 24 * 3_600_000).toISOString()
  const { data, error } = await admin
    .from('events')
    .select('created_by')
    .eq('status', 'finished')
    .gte('created_at', since)
    .or('and(kind.eq.lounge,lounge_change_id.is.null),and(kind.eq.lounge,lounge_table_id.is.null),and(kind.eq.war,lounge_table_id.is.null,vouched_by.is.null)')
    .limit(2000)
  if (error) throw new Error(error.message)
  const creators = [...new Set((data ?? []).map((e) => e.created_by as string))].slice(0, maxUsers)

  for (const id of creators) {
    if (Date.now() - started > budgetMs) break
    try {
      const { data: auth } = await admin.auth.admin.getUserById(id)
      const identity = auth.user?.identities?.find((i) => i.provider === 'discord')
      const discordId = (identity?.identity_data?.provider_id as string | undefined) || (identity?.identity_data?.sub as string | undefined)
      if (!discordId) continue
      const r = await syncLounge(admin, id, discordId)
      out.users++
      out.lounge += r.verified.lounge
      out.wars += r.verified.wars
    } catch (err) {
      console.error('reverify', id, err)
      out.errors++
    }
  }
  return out
}

/** Tiempo máximo de cada sincronización dedicado a averiguar el MMR de los compañeros (lo que falte se completa en la siguiente) */
const PARTNER_BUDGET_MS = 14_000
const PARTNER_CONCURRENCY = 6

/**
 * Averigua el MMR que tenían tus compañeros de SQ antes de cada mesa: se pide el historial de cada compañero (por id) y se busca
 * el cambio de esa misma mesa. Se guarda en lounge_changes.partner_mmrs; las mesas sin resolver se reintentan en la siguiente.
 */
async function fillPartnerMmrs(admin: SupabaseClient, target: LoungeTarget, changes: LoungeChange[]): Promise<number> {
  const need = changes.filter(
    (c) =>
      c.reason === 'Table' &&
      c.tier === 'SQ' &&
      c.partnerIds.length > 0 &&
      c.partnerScores.length === c.partnerIds.length &&
      (c.partnerMmrs.length !== c.partnerIds.length || c.partnerNames.length !== c.partnerIds.length),
  )
  if (need.length === 0) return 0

  const keys = [...new Set(need.flatMap((c) => c.partnerIds.map((id) => `${id}|${c.season}`)))]
  const history = new Map<string, LoungeChange[]>()
  const names = new Map<number, string>()
  const started = Date.now()
  let next = 0
  await Promise.all(
    Array.from({ length: PARTNER_CONCURRENCY }, async () => {
      while (next < keys.length && Date.now() - started < PARTNER_BUDGET_MS) {
        const key = keys[next++]
        const [id, season] = key.split('|')
        try {
          const d = await loungeGet<PlayerDetails>(`player/details?id=${id}&game=${LOUNGE_GAME}&season=${season}`)
          history.set(key, parseChanges(d?.mmrChanges, Number(season)))
          if (d?.name) names.set(Number(id), d.name)
        } catch {
          // se reintenta en la siguiente sincronización
        }
      }
    }),
  )

  let filled = 0
  const done: { c: LoungeChange; mmrs: (number | null)[]; partnerNames: (string | null)[] }[] = []
  for (const c of need) {
    const lists = c.partnerIds.map((id) => history.get(`${id}|${c.season}`))
    if (lists.some((l) => l === undefined)) continue
    done.push({
      c,
      mmrs: c.partnerIds.map((_, i) => partnerMmrBefore(c, c.partnerScores[i], lists[i] ?? [])),
      partnerNames: c.partnerIds.map((id) => names.get(id) ?? null),
    })
  }
  for (const part of chunks(done, 10)) {
    await Promise.all(
      part.map(async ({ c, mmrs, partnerNames }) => {
        const { error } = await admin
          .from(target.changes)
          .update({ partner_mmrs: mmrs, partner_names: partnerNames })
          .eq(target.keyCol, target.key)
          .eq('reason', 'Table')
          .eq('change_id', c.changeId)
        if (!error) {
          c.partnerMmrs = mmrs
          c.partnerNames = partnerNames
          filled++
        }
      }),
    )
  }
  return filled
}

/** Tiempo máximo de cada sincronización dedicado a descargar mesas para saber el puesto individual */
const PLACE_BUDGET_MS = 8_000

/**
 * Averigua el puesto individual del jugador en cada mesa (entre todos los jugadores, por puntos; los empates comparten puesto).
 * El id del cambio de MMR de una mesa es el id de la mesa. Empieza por las más recientes y lo que falte se completa en la
 * siguiente sincronización.
 */
async function fillPlaces(admin: SupabaseClient, target: LoungeTarget, changes: LoungeChange[]): Promise<number> {
  const need = changes.filter((c) => c.reason === 'Table' && c.place == null && c.score !== null).sort((a, b) => b.time.localeCompare(a.time))
  let filled = 0
  let next = 0
  const started = Date.now()
  await Promise.all(
    Array.from({ length: PARTNER_CONCURRENCY }, async () => {
      while (next < need.length && Date.now() - started < PLACE_BUDGET_MS) {
        const c = need[next++]
        try {
          const t = await loungeGet<LoungeTable>(`table?tableId=${c.changeId}`)
          // 0 = la mesa ya no existe o no trae tu puntuación: no se vuelve a pedir
          const place = t ? (placeInTable(t, c.score as number) ?? 0) : 0
          const { error } = await admin.from(target.changes).update({ player_place: place }).eq(target.keyCol, target.key).eq('reason', 'Table').eq('change_id', c.changeId)
          if (!error) {
            c.place = place
            filled++
          }
        } catch {
          // se reintenta en la siguiente sincronización
        }
      }
    }),
  )
  return filled
}

// ───────────────────────── Caché pública del bot (sin registro en la web) ─────────────────────────

/** Jugador del Lounge de un Discord (cualquiera, esté o no en MKW Hub) */
export type CachedLoungePlayer = { loungeId: number; name: string }

/** Una cuenta sin sincronizar nunca (la sincroniza quien dibuja la imagen la primera vez) */
export const NEVER_SYNCED = '1970-01-01T00:00:00Z'

/**
 * Quién es en el Lounge un Discord: primero la caché; si no está, se pregunta al Lounge (una llamada rápida) y se crea la
 * ficha vacía, que rellena la primera tarjeta que se dibuje y luego el trabajo automático. null si no tiene cuenta en el Lounge.
 * Anota que se ha pedido ahora para que se refresque con frecuencia mientras se use.
 */
export async function loungePlayerForDiscord(admin: SupabaseClient, discordId: string): Promise<CachedLoungePlayer | null> {
  const now = new Date().toISOString()
  const { data: hit } = await admin.from('lounge_cache_players').select('lounge_id, name').eq('discord_id', discordId).maybeSingle()
  if (hit) {
    await admin.from('lounge_cache_players').update({ requested_at: now }).eq('discord_id', discordId)
    return { loungeId: hit.lounge_id as number, name: hit.name as string }
  }
  const found = await findPlayer(discordId, 2_000)
  if (!found) return null
  const { error } = await admin
    .from('lounge_cache_players')
    .upsert({ lounge_id: found.playerId, discord_id: discordId, name: found.name, season: 0, synced_at: NEVER_SYNCED, requested_at: now }, { onConflict: 'lounge_id' })
  if (error) throw new Error(error.message)
  return { loungeId: found.playerId, name: found.name }
}

/** Descarga completa de un jugador de la caché (para la primera vez y para el cambio diario) */
async function syncCachePlayer(admin: SupabaseClient, loungeId: number, name: string, discordId: string | null, quick = false): Promise<void> {
  await syncAccount(admin, cacheTarget(loungeId, discordId), { playerId: loungeId, name }, quick)
}

/** Primera descarga si la ficha está vacía; si no, no hace nada (lo demás lo mantiene el trabajo automático) */
export async function ensureCachePlayer(admin: SupabaseClient, loungeId: number): Promise<void> {
  const { data } = await admin.from('lounge_cache_players').select('name, discord_id, synced_at').eq('lounge_id', loungeId).maybeSingle()
  if (!data || Date.parse(data.synced_at as string) > Date.parse(NEVER_SYNCED)) return
  await syncCachePlayer(admin, loungeId, data.name as string, (data.discord_id as string | null) ?? null, true)
}

/** ¿Hay mesas de esta ficha sin su puesto individual? (se rellenan poco a poco en cada descarga completa) */
async function missingPlaces(admin: SupabaseClient, loungeId: number): Promise<boolean> {
  const { data } = await admin.from('lounge_cache_changes').select('change_id').eq('lounge_id', loungeId).eq('reason', 'Table').is('player_place', null).not('score', 'is', null).limit(1)
  return (data?.length ?? 0) > 0
}

/**
 * Actualización barata: una sola llamada al Lounge (la temporada guardada) y solo se hace la descarga completa si hay algún cambio
 * de MMR nuevo o faltan puestos por rellenar. Si no, solo se anota la hora de la comprobación.
 */
async function refreshCachePlayer(admin: SupabaseClient, row: { lounge_id: number; name: string; discord_id: string | null; season: number }, forceFull: boolean): Promise<'full' | 'checked'> {
  const loungeId = row.lounge_id
  const full = async () => {
    await syncCachePlayer(admin, loungeId, row.name, row.discord_id)
    return 'full' as const
  }
  if (forceFull || row.season < 1) return full()
  const d = await loungeGet<PlayerDetails>(`player/details?id=${loungeId}&game=${LOUNGE_GAME}&season=${row.season}`)
  if (!d) return full()
  const { data: stored } = await admin.from('lounge_cache_changes').select('change_id, reason').eq('lounge_id', loungeId).eq('season', row.season).limit(5000)
  const have = new Set((stored ?? []).map((r) => `${r.reason}|${r.change_id}`))
  const fresh = parseChanges(d.mmrChanges, row.season).some((c) => !have.has(`${c.reason}|${c.changeId}`))
  if (fresh || (await missingPlaces(admin, loungeId))) return full()
  await admin.from('lounge_cache_players').update({ synced_at: new Date().toISOString() }).eq('lounge_id', loungeId)
  return 'checked'
}

/**
 * Trabajo automático (pg_cron cada minuto → api/sync?job=lounge): mantiene al día la caché del bot.
 *  - Quien se ha pedido en las últimas 6 h se comprueba cada `hotMs` (por defecto 3 min).
 *  - Quien se pidió en los últimos 14 días, cada hora.
 *  - Con `full` (cron diario) se descarga completo a todos, para recoger cambios de temporada.
 * Los más antiguos primero y para al llegar a `budgetMs`.
 */
export async function syncStaleLounge(
  admin: SupabaseClient,
  opts: { full?: boolean; hotMs?: number; budgetMs?: number } = {},
): Promise<{ due: number; full: number; checked: number; errors: number }> {
  const { full = false, hotMs = 3 * 60_000, budgetMs = 45_000 } = opts
  const started = Date.now()
  const iso = (ms: number) => new Date(started - ms).toISOString()
  const base = () => admin.from('lounge_cache_players').select('lounge_id, name, discord_id, season, synced_at, requested_at')
  const rows = full
    ? await base().order('synced_at', { ascending: true }).limit(300)
    : await base()
        .or(`and(requested_at.gt.${iso(6 * 3_600_000)},synced_at.lt.${iso(hotMs)}),and(requested_at.gt.${iso(14 * 24 * 3_600_000)},synced_at.lt.${iso(3_600_000)})`)
        .order('synced_at', { ascending: true })
        .limit(100)
  if (rows.error) throw new Error(rows.error.message)
  const out = { due: rows.data?.length ?? 0, full: 0, checked: 0, errors: 0 }
  for (const row of rows.data ?? []) {
    if (Date.now() - started > budgetMs) break
    try {
      const r = await refreshCachePlayer(admin, row as { lounge_id: number; name: string; discord_id: string | null; season: number }, full)
      out[r === 'full' ? 'full' : 'checked']++
    } catch (err) {
      console.error('lounge cache refresh', row.lounge_id, err)
      out.errors++
    }
  }
  return out
}
