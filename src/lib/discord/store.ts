import type { SupabaseClient } from '@supabase/supabase-js'
import type { EventDetail, EventPlayer, EventRace, GameEvent } from '../events'
import { sanitizeEventDetail } from '../eventSanitize.js'
import type { LoungeChange } from '../lounge.js'
import { buildLastEvents } from '../loungeLast.js'
import { loungePlayerForDiscord } from '../loungeSync.js'
import { rankTeams } from '../teamRank.js'
import { fetchTimeline } from '../timelineQuery.js'
import type { BotStore, TeamRef } from './bot.js'
import type { TimeRow } from './timeView.js'

type TeamRow = { id: number; name: string; tag: string; logo_url: string | null }
const toTeamRef = (t: TeamRow): TeamRef => ({ id: t.id, name: t.name, tag: t.tag, logoUrl: t.logo_url })

/** Equipos con el club al que pertenecen (para ordenar los resultados igual que el buscador de la web) */
type SearchableTeam = TeamRow & { parent_name: string | null }

/** Hay unos cientos de equipos: se cargan todos y se guardan un minuto, así el autocompletado (que Discord pide en cada letra) no consulta la base de datos cada vez */
const TEAM_CACHE_MS = 60_000
let teamCache: { at: number; rows: SearchableTeam[] } | null = null

type LoungeAccountRow = {
  name: string
  season: number
  mmr: number | null
  max_mmr: number | null
  overall_rank: number | null
  total_players: number | null
  rank_name: string | null
}

type LoungeChangeRow = {
  change_id: number
  season: number
  time: string
  new_mmr: number
  delta: number
  reason: string
  score: number | null
  partner_scores: number[] | null
  partner_ids: number[] | null
  partner_mmrs: (number | null)[] | null
  partner_names: (string | null)[] | null
  rank: number | null
  player_place: number | null
  tier: string | null
  num_teams: number | null
  num_players: number | null
}

const toLoungeChange = (c: LoungeChangeRow): LoungeChange => ({
  changeId: c.change_id,
  season: c.season,
  time: c.time,
  newMmr: c.new_mmr,
  delta: c.delta,
  reason: c.reason,
  score: c.score,
  partnerScores: c.partner_scores ?? [],
  partnerIds: c.partner_ids ?? [],
  partnerMmrs: c.partner_mmrs ?? [],
  partnerNames: c.partner_names ?? [],
  rank: c.rank,
  place: c.player_place,
  tier: c.tier,
  numTeams: c.num_teams,
  numPlayers: c.num_players,
})

/**
 * BotStore sobre Supabase con la clave secreta (service_role).
 * Toda la escritura de eventos pasa por las funciones bot_* de la migración 0012, que fijan
 * el perfil de quien ejecuta el comando y llaman a las mismas funciones que usa la web.
 */
export function supabaseBotStore(db: SupabaseClient): BotStore {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await db.rpc(fn, args)
    if (error) throw new Error(error.message)
    return data as T
  }
  const check = <T>(res: { data: T; error: { message: string } | null }): T => {
    if (res.error) throw new Error(res.error.message)
    return res.data
  }

  return {
    profileForDiscord: (discordUserId) =>
      rpc<string | null>('bot_profile_for_discord', { discord_user_id: discordUserId }),

    async getActive(channelId) {
      const row = check(
        await db.from('discord_channel_events').select('event_id, lineup').eq('channel_id', channelId).maybeSingle(),
      ) as { event_id: string; lineup: (number | string)[] | null } | null
      return row ? { eventId: row.event_id, lineup: (row.lineup ?? []).map(Number) } : null
    },

    async setActive(channelId, active, startedBy) {
      check(
        await db.from('discord_channel_events').upsert({
          channel_id: channelId,
          event_id: active.eventId,
          lineup: active.lineup,
          started_by: startedBy,
          updated_at: new Date().toISOString(),
        }),
      )
    },

    async setLineup(channelId, lineup) {
      check(
        await db
          .from('discord_channel_events')
          .update({ lineup, updated_at: new Date().toISOString() })
          .eq('channel_id', channelId),
      )
    },

    // Mismas consultas que getEvent() de src/lib/events.ts (que usa el cliente del navegador)
    async getEvent(eventId) {
      const [ev, players, races] = await Promise.all([
        db.from('events').select('*').eq('id', eventId).maybeSingle(),
        db.from('event_players').select('id, event_id, name, profile_id').eq('event_id', eventId).order('id'),
        db
          .from('event_races')
          .select('id, race_no, track_id, missing_home, missing_away, opponent_results, race_results(player_id, position)')
          .eq('event_id', eventId)
          .order('race_no'),
      ])
      const event = check(ev) as GameEvent | null
      if (!event) return null
      return sanitizeEventDetail({ event, players: check(players) as EventPlayer[], races: check(races) as EventRace[] } satisfies EventDetail)
    },

    async teamsOf(profileId) {
      const rows = check(
        await db.from('team_members').select('teams(id, name, tag, logo_url)').eq('profile_id', profileId),
      ) as unknown as { teams: TeamRow | TeamRow[] | null }[]
      return rows.flatMap((r) => (Array.isArray(r.teams) ? r.teams : r.teams ? [r.teams] : [])).map(toTeamRef)
    },

    async teamsByTag(tag) {
      // ilike sin comodines = igual sin distinguir mayúsculas (se escapan % y _)
      const pattern = tag.replace(/[\\%_]/g, (c) => `\\${c}`)
      return (check(await db.from('teams').select('id, name, tag, logo_url').ilike('tag', pattern).limit(5)) as TeamRow[]).map(toTeamRef)
    },

    // Como el buscador de la web (src/lib/teamRank.ts): primero el tag exacto, luego por nombre y por club, sin distinguir tildes
    async searchTeams(query) {
      const q = query.trim()
      if (!q) return []
      if (!teamCache || Date.now() - teamCache.at > TEAM_CACHE_MS) {
        const rows = check(await db.from('teams').select('id, name, tag, logo_url, parent_name').order('name').limit(5000)) as SearchableTeam[]
        teamCache = { at: Date.now(), rows }
      }
      return rankTeams(q, teamCache.rows).slice(0, 25).map(toTeamRef)
    },

    async teamById(id) {
      const row = check(await db.from('teams').select('id, name, tag, logo_url').eq('id', id).maybeSingle()) as TeamRow | null
      return row ? toTeamRef(row) : null
    },

    // Mesas oficiales del Lounge (caché pública del bot): no hace falta haber entrado en la web ni apuntarlas
    loungePlayer: (discordId) => loungePlayerForDiscord(db, discordId),

    async lastLoungeEvents(loungeId, count) {
      const [chRes, accRes] = await Promise.all([
        db.from('lounge_cache_changes').select('*').eq('lounge_id', loungeId).eq('reason', 'Table').order('time', { ascending: false }).limit(5000),
        db.from('lounge_cache_players').select('name, mmr, max_mmr').eq('lounge_id', loungeId).maybeSingle(),
      ])
      const changes = (check(chRes) as LoungeChangeRow[]).map(toLoungeChange)
      const acc = check(accRes) as { name: string; mmr: number | null; max_mmr: number | null } | null
      const { events, total, peak } = buildLastEvents(changes, count)
      return { name: acc?.name ?? String(loungeId), mmr: acc?.mmr ?? null, peak: Math.max(acc?.max_mmr ?? 0, peak ?? 0) || null, total, events }
    },

    // Caché pública del Lounge (misma forma que lo que enseña la web en getLoungeData() de src/lib/loungeApi.ts)
    async lounge(loungeId) {
      const [acc, ch] = await Promise.all([
        db.from('lounge_cache_players').select('name, season, mmr, max_mmr, overall_rank, total_players, rank_name').eq('lounge_id', loungeId).maybeSingle(),
        db.from('lounge_cache_changes').select('*').eq('lounge_id', loungeId).order('time').limit(5000),
      ])
      const a = check(acc) as LoungeAccountRow | null
      if (!a) return null
      return {
        name: a.name,
        season: a.season,
        mmr: a.mmr,
        maxMmr: a.max_mmr,
        overallRank: a.overall_rank,
        totalPlayers: a.total_players,
        rankName: a.rank_name,
        changes: (check(ch) as LoungeChangeRow[]).map(toLoungeChange),
      }
    },

    canEdit: (actor, eventId) => rpc<boolean>('bot_can_edit_event', { actor, target: eventId }),

    createEvent: (actor, a) =>
      rpc<string>('bot_create_event', {
        actor,
        kind: a.kind,
        team_tag: a.teamTag,
        opponent_tag: a.opponentTag,
        players: a.players,
        team_id: a.teamId,
        team_name: a.teamName,
        opponent_team_id: a.opponentTeamId,
        opponent_name: a.opponentName,
        opponent_players: a.opponentPlayers.length > 0 ? a.opponentPlayers : null,
      }),

    addPlayer: (actor, eventId, entry) => rpc<number>('bot_add_event_player', { actor, target: eventId, entry }),

    saveRace: (actor, eventId, raceNo, trackId, results, missingHome, missingAway, isSection, opponentResults) =>
      rpc<void>('bot_save_race', {
        actor,
        target: eventId,
        race_no: raceNo,
        track_id: trackId,
        results,
        missing_home: missingHome,
        missing_away: missingAway,
        is_section: isSection,
        opponent_results: opponentResults,
      }),

    finishEvent: (actor, eventId) => rpc<void>('bot_finish_event', { actor, target: eventId }),

    deleteRace: (actor, eventId, raceNo) => rpc<void>('bot_delete_race', { actor, target: eventId, race_no: raceNo }),

    deleteEvent: (actor, eventId) => rpc<void>('bot_delete_event', { actor, target: eventId }),

    timeline: (profileId) => fetchTimeline(db, profileId),

    // Contrarreloj: escribe en time_trials, la misma tabla que la web
    // Cualquiera puede subir tiempos (con o sin perfil en la web); borrar los de otra persona solo pueden los editores, moderadores y admins
    setTime: (discordId, displayName, t) =>
      rpc<number | null>('bot_set_time_any', { discord_user_id: discordId, display_name: displayName, track_id: t.trackId, category: t.category, nita: t.nita, time_ms: t.timeMs, proof_url: t.proofUrl }),

    deleteTime: (discordId, trackId, category, nita) => rpc<number | null>('bot_delete_time_any', { discord_user_id: discordId, track_id: trackId, category, nita }),

    modDeleteTime: (actor, targetDiscordId, trackId, category, nita) =>
      rpc<number | null>('bot_mod_delete_time', { actor, target_discord_id: targetDiscordId, track_id: trackId, category, nita }),

    timesOf: (who, category, nita, trackId) => fetchTimes(db, { profileIds: who.profileId ? [who.profileId] : [], discordId: who.discordId, category, nita, trackId }),

    async teamTimes(teamId, category, nita, trackId) {
      const members = check(await db.from('team_members').select('profile_id').eq('team_id', teamId)) as { profile_id: string }[]
      return fetchTimes(db, { profileIds: members.map((m) => m.profile_id), category, nita, trackId })
    },

    async profileName(profileId) {
      const row = check(await db.from('profiles').select('username').eq('id', profileId).maybeSingle()) as { username: string } | null
      return row?.username ?? profileId
    },
  }
}

type TimeTrialRow = { track_id: string; time_ms: number; player_name: string; profile_id: string | null }

/** Tiempos de contrarreloj de unos perfiles en una categoría y modo (de una pista o de todas), paginados porque Supabase da 1000 filas como máximo */
async function fetchTimes(
  db: SupabaseClient,
  q: { profileIds: string[]; discordId?: string; category: 'race' | 'flap'; nita: boolean; trackId?: string },
): Promise<TimeRow[]> {
  // Por perfil y, si se da, también por Discord ID (los tiempos subidos sin cuenta en la web solo llevan eso)
  const who = [...(q.profileIds.length ? [`profile_id.in.(${q.profileIds.join(',')})`] : []), ...(q.discordId && /^\d{1,25}$/.test(q.discordId) ? [`discord_id.eq.${q.discordId}`] : [])]
  if (who.length === 0) return []
  const PAGE = 1000
  const out: TimeRow[] = []
  for (let from = 0; from < 10 * PAGE; from += PAGE) {
    let query = db
      .from('time_trials')
      .select('track_id, time_ms, player_name, profile_id')
      .or(who.join(','))
      .eq('category', q.category)
      .eq('nita', q.nita)
    if (q.trackId) query = query.eq('track_id', q.trackId)
    const { data, error } = await query.order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = data as TimeTrialRow[]
    out.push(...rows.map((r) => ({ trackId: r.track_id, timeMs: r.time_ms, playerName: r.player_name, profileId: r.profile_id })))
    if (rows.length < PAGE) break
  }
  return out
}
