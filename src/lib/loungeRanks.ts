/*
 * Rangos del Lounge de MKCentral (Mario Kart World, 12 jugadores) con el MMR desde el que empieza cada uno y su color oficial.
 * Los umbrales salen de https://lounge.mkcentral.com/api/player/stats (campo `ranks`, temporada 3) y los colores de la hoja de estilos de
 * la web del Lounge (/css/site.css, `.rank-color[data-rank=…]`): la API no publica colores. Si en otra temporada cambian los umbrales,
 * se actualizan aquí. Puro y sin imports a propósito: lo usan las tarjetas de estadísticas del bot (funciones de Vercel).
 */
export type LoungeRank = { name: string; /** MMR desde el que empieza el rango */ min: number; color: string }

/** De menor a mayor */
export const LOUNGE_RANKS: readonly LoungeRank[] = [
  { name: 'Iron', min: 0, color: '#817876' },
  { name: 'Bronze', min: 2000, color: '#b45f06' },
  { name: 'Silver', min: 4000, color: '#cccccc' },
  { name: 'Gold', min: 6000, color: '#f1c232' },
  { name: 'Platinum', min: 8000, color: '#3fabb8' },
  { name: 'Sapphire', min: 9500, color: '#286cd3' },
  { name: 'Ruby', min: 11000, color: '#d51c5e' },
  { name: 'Diamond', min: 12500, color: '#b9f2ff' },
  { name: 'Master', min: 14000, color: '#9370db' },
  { name: 'Grandmaster', min: 15000, color: '#a3022c' },
]

/** Rango que corresponde a un MMR (por debajo de 0, el más bajo) */
export function rankOfMmr(mmr: number): LoungeRank {
  let found = LOUNGE_RANKS[0]
  for (const r of LOUNGE_RANKS) if (mmr >= r.min) found = r
  return found
}

/** Color del rango de un MMR como número, para el borde de color de los mensajes de Discord */
export const rankColorInt = (mmr: number): number => parseInt(rankOfMmr(mmr).color.replace('#', ''), 16)
