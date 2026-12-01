/*
 * Cómo se ordenan los equipos al buscarlos (el buscador de la cabecera, el de las tablas y el autocompletado del bot de Discord).
 * Puro y sin imports a propósito: lo cargan también las funciones de Vercel (api/discord.ts), que no pueden tocar supabase.ts.
 */

/** Minúsculas y sin tildes, para comparar "Estadísticas" con "estadisticas" */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Lo que hace falta de un equipo para buscarlo */
export type TeamLike = { name: string; tag: string; parent_name?: string | null }

const words = (s: string) => s.split(/[\s\-.'·/]+/)

/**
 * Puntuación de un equipo frente a lo escrito (0 = no coincide). El tag manda: primero los equipos cuyo tag es justo lo
 * escrito, luego los que empiezan por ello y los que lo contienen; después el nombre (igual, empieza por, alguna palabra
 * empieza por, contiene) y, al final, el club al que pertenecen.
 */
export function teamMatchRank(query: string, team: TeamLike): number {
  const q = normalize(query)
  if (!q) return 0
  const tag = normalize(team.tag)
  const name = normalize(team.name)
  const parent = team.parent_name ? normalize(team.parent_name) : ''
  if (tag === q) return 1000
  if (tag.startsWith(q)) return 800
  if (tag.includes(q)) return 600
  if (name === q) return 500
  if (name.startsWith(q)) return 400
  if (parent === q) return 350
  if (words(name).some((w) => w.startsWith(q))) return 300
  if (parent.startsWith(q)) return 250
  if (name.includes(q)) return 200
  if (parent.includes(q)) return 100
  return 0
}

/** Equipos que coinciden con lo escrito, los mejores primero (a igualdad, por nombre) */
export function rankTeams<T extends TeamLike>(query: string, teams: T[]): T[] {
  return teams
    .map((team) => ({ team, rank: teamMatchRank(query, team) }))
    .filter((x) => x.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.team.name.localeCompare(b.team.name, undefined, { sensitivity: 'base' }))
    .map((x) => x.team)
}
