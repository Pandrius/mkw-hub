import type { SupabaseClient } from '@supabase/supabase-js'
import type { EventDetail, EventPlayer, EventRace, GameEvent } from '../events'
import { sanitizeEventDetail } from '../eventSanitize.js'
import type { LoungeChange } from '../lounge.js'
import { buildLastEvents, type LoungeTableInfo, type RawLastEvent } from '../loungeLast.js'
import { rankTeams } from '../teamRank.js'
import { fetchTimeline } from '../timelineQuery.js'
import type { BotStore, TeamRef } from './bot.js'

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

    // Eventos de Lounge verificados (misma regla que la web: verify.ts) con la mesa oficial enlazada y las posiciones de cada carrera
    async lastLoungeEvents(profileId, count) {
      const [evRes, accRes, profRes] = await Promise.all([
        db
          .from('events')
          .select(
            'id, kind, created_at, played_on, lounge_change_id, lounge_table_id, lounge_tier, trusted, vouched_by, proof_status, event_players!inner(id, profile_id), event_races(race_no, is_section, race_results(player_id, position))',
          )
          .eq('kind', 'lounge')
          .eq('status', 'finished')
          .eq('event_players.profile_id', profileId)
          .order('created_at', { ascending: false })
          .limit(300),
        db.from('lounge_players').select('mmr').eq('profile_id', profileId).maybeSingle(),
        db.from('profiles').select('username').eq('id', profileId).maybeSingle(),
      ])
      const rows = check(evRes) as unknown as RawLastEvent[]
      const changeIds = rows.map((r) => r.lounge_change_id).filter((n): n is number => typeof n === 'number')
      const tables = new Map<number, LoungeTableInfo>()
      if (changeIds.length > 0) {
        const changes = check(
          await db.from('lounge_changes').select('change_id, new_mmr, delta, rank, tier').eq('profile_id', profileId).eq('reason', 'Table').in('change_id', changeIds),
        ) as { change_id: number; new_mmr: number; delta: number; rank: number | null; tier: string | null }[]
        for (const c of changes) tables.set(c.change_id, { delta: c.delta, newMmr: c.new_mmr, rank: c.rank, tier: c.tier })
      }
      const { events, total } = buildLastEvents(rows, tables, count)
      const acc = check(accRes) as { mmr: number | null } | null
      const prof = check(profRes) as { username: string } | null
      return { name: prof?.username ?? profileId, mmr: acc?.mmr ?? null, total, events }
    },

    // Mismas tablas que getLoungeData() de src/lib/loungeApi.ts (que usa el cliente del navegador)
    async lounge(profileId) {
      const [acc, ch] = await Promise.all([
        db.from('lounge_players').select('name, season, mmr, max_mmr, overall_rank, total_players, rank_name').eq('profile_id', profileId).maybeSingle(),
        db.from('lounge_changes').select('*').eq('profile_id', profileId).order('time').limit(5000),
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
      }),

    addPlayer: (actor, eventId, entry) => rpc<number>('bot_add_event_player', { actor, target: eventId, entry }),

    saveRace: (actor, eventId, raceNo, trackId, results, missingHome, missingAway) =>
      rpc<void>('bot_save_race', {
        actor,
        target: eventId,
        race_no: raceNo,
        track_id: trackId,
        results,
        missing_home: missingHome,
        missing_away: missingAway,
      }),

    finishEvent: (actor, eventId) => rpc<void>('bot_finish_event', { actor, target: eventId }),

    deleteRace: (actor, eventId, raceNo) => rpc<void>('bot_delete_race', { actor, target: eventId, race_no: raceNo }),

    deleteEvent: (actor, eventId) => rpc<void>('bot_delete_event', { actor, target: eventId }),

    timeline: (profileId) => fetchTimeline(db, profileId),

    async profileName(profileId) {
      const row = check(await db.from('profiles').select('username').eq('id', profileId).maybeSingle()) as { username: string } | null
      return row?.username ?? profileId
    },
  }
}
