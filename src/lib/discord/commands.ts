/**
 * Definición de los comandos de barra del bot (se registran con scripts/register-discord-commands.mjs).
 * Sin imports a propósito: el script de registro lo carga directamente con Node.
 *
 * Nombres y opciones en inglés; las descripciones salen en español para quien tenga Discord en español.
 * /help se genera a partir de esta lista (src/lib/discord/help.ts), así que cada comando se describe una sola vez.
 *
 * Tipos de opción: 1 = subcomando, 3 = texto, 4 = entero, 5 = sí/no, 6 = usuario de Discord.
 * contexts: 0 = servidor, 1 = MD con el bot. integration_types: 0 = instalado en servidor.
 */

/** Descripción en inglés (la de por defecto) y en español (es-ES / es-419) */
const d = (en: string, es: string) => ({ description: en, description_localizations: { 'es-ES': es, 'es-419': es } })

const trackOption = {
  name: 'track',
  ...d('Track abbreviation (e.g. rDKP, CC, RR)', 'Abreviatura de la pista (p. ej. rDKP, CC, RR)'),
  type: 3,
  required: true,
  autocomplete: true,
}

const positionsOption = {
  name: 'positions',
  ...d(
    'War: "1 3 5 7 9 11" (x = absent) or "name 1 name 5…". Lounge: your position',
    'War: "1 3 5 7 9 11" (x = ausente) o "nombre 1 nombre 5…". Lounge: tu posición',
  ),
  type: 3,
  required: true,
  autocomplete: true,
}

const sectionOption = {
  name: 'section',
  ...d('Mark it as a section: it does not count in track stats', 'Márcala como tramo: no cuenta en las estadísticas de pista'),
  type: 5,
}

const missingOpponentOption = {
  name: 'missing_opponent',
  ...d('Opponent players missing in this race (0-2)', 'Jugadores del rival que faltan en esta carrera (0-2)'),
  type: 4,
  min_value: 0,
  max_value: 2,
}

const raceNumberOption = (required: boolean) => ({
  name: 'number',
  ...(required
    ? d('Race number to fix (1-12)', 'Número de la carrera a corregir (1-12)')
    : d('Race number (defaults to the next one)', 'Número de carrera (por defecto, la siguiente)')),
  type: 4,
  required,
  min_value: 1,
  max_value: 12,
})

// --- Estadísticas -------------------------------------------------------------------------------
const typeOption = {
  name: 'type',
  ...d('Which events to count (default: all)', 'Qué eventos contar (por defecto, todos)'),
  type: 3,
  choices: [
    { name: 'All', value: 'all', name_localizations: { 'es-ES': 'Todo', 'es-419': 'Todo' } },
    { name: 'War', value: 'war' },
    { name: 'Lounge', value: 'lounge' },
    { name: 'SQ', value: 'sq' },
  ],
}

const eventsOption = {
  name: 'events',
  ...d('Only your last N events (default: all of them)', 'Solo tus últimos N eventos (por defecto, todos)'),
  type: 4,
  min_value: 1,
  max_value: 100,
}

const playerOption = {
  name: 'player',
  ...d('Another player (default: you)', 'Otro jugador (por defecto, tú)'),
  type: 6,
}

/** Diseños de las tablas (los mismos de la web, ids de PRESETS en warDesign.ts); el primero es el que se usa si no se elige */
const DESIGN_CHOICES = [
  ['official', 'Official', 'Oficial'],
  ['asphalt', 'Asphalt', 'Asfalto'],
  ['light', 'Light', 'Claro'],
  ['neon', 'Neon', 'Neón'],
  ['sunset', 'Sunset', 'Atardecer'],
  ['ocean', 'Ocean', 'Océano'],
  ['versus', 'Versus', 'Versus'],
  ['arcade', 'Arcade', 'Arcade'],
  ['frost', 'Frost', 'Hielo'],
  ['lava', 'Lava', 'Lava'],
].map(([value, en, es]) => ({ name: en, value, name_localizations: { 'es-ES': es, 'es-419': es } }))

const base = { type: 1, contexts: [0, 1], integration_types: [0] }

// --- Contrarreloj -------------------------------------------------------------------------------
const flapOption = {
  name: 'flap',
  ...d('Fast lap instead of the full race', 'Vuelta rápida en vez de la carrera completa'),
  type: 5,
}

const nitaOption = {
  name: 'nita',
  ...d('NITA: no items', 'NITA: sin objetos'),
  type: 5,
}

const teamTimesOption = {
  name: 'team',
  ...d('A team instead of a player: pick one from the list', 'Un equipo en vez de un jugador: elige uno de la lista'),
  type: 3,
  autocomplete: true,
  max_length: 60,
}

export const COMMANDS = [
  {
    ...base,
    name: 'help',
    ...d('List the bot commands and what they do', 'Lista los comandos del bot y para qué sirven'),
  },
  {
    ...base,
    name: 'register',
    ...d('Connect your Discord to your MKW Hub account to record events and times', 'Conecta tu Discord con tu cuenta de MKW Hub para apuntar eventos y tiempos'),
  },
  {
    ...base,
    name: 'event',
    ...d('MKW Hub events (war or lounge) in this channel', 'Eventos de MKW Hub (war o lounge) en este canal'),
    options: [
      {
        type: 1,
        name: 'start',
        ...d('Start a war or a lounge in this channel', 'Empieza una war o un lounge en este canal'),
        options: [
          {
            name: 'kind',
            ...d('War (6v6) or Lounge', 'War (6v6) o Lounge'),
            type: 3,
            required: true,
            choices: [
              { name: 'War', value: 'war' },
              { name: 'Lounge', value: 'lounge' },
            ],
          },
          {
            name: 'players',
            ...d(
              'War only: 6 comma-separated players (User = in-game name). In a lounge you play yourself',
              'Solo war: 6 jugadores separados por comas (Usuario = nombre en el juego). En un lounge juegas tú',
            ),
            type: 3,
          },
          {
            name: 'tag',
            ...d('Your team tag (defaults to your MKC team)', 'Tag de tu equipo (por defecto, tu equipo de MKC)'),
            type: 3,
            max_length: 12,
          },
          {
            name: 'opponent',
            ...d('Opponent team: pick one or type its tag', 'Equipo rival: elige uno o escribe su tag'),
            type: 3,
            autocomplete: true,
            max_length: 60,
          },
          {
            name: 'opponent_players',
            ...d(
              'Opponent players (6, comma-separated) to record their positions and get the full table',
              'Jugadores del rival (6, separados por comas) para apuntar sus posiciones y tener la tabla completa',
            ),
            type: 3,
            max_length: 400,
          },
          {
            name: 'force',
            ...d(
              'Replace the open event of this channel (it stays open on the website)',
              'Sustituye el evento abierto de este canal (sigue abierto en la web)',
            ),
            type: 5,
          },
        ],
      },
      {
        type: 1,
        name: 'show',
        ...d('Show the scoreboard of this channel’s event', 'Muestra el marcador del evento de este canal'),
      },
      {
        type: 1,
        name: 'finish',
        ...d(
          'Finish the event (asks for confirmation; it is locked afterwards)',
          'Finaliza el evento (pide confirmación; después queda bloqueado)',
        ),
      },
    ],
  },
  {
    ...base,
    name: 'race',
    ...d('Record a race of this channel’s event', 'Registra una carrera del evento de este canal'),
    options: [trackOption, positionsOption, raceNumberOption(false), missingOpponentOption, sectionOption],
  },
  {
    ...base,
    name: 'fix',
    ...d('Fix an already recorded race', 'Corrige una carrera ya registrada'),
    options: [raceNumberOption(true), trackOption, positionsOption, missingOpponentOption, sectionOption],
  },
  {
    ...base,
    name: 'sub',
    ...d('Substitution in this channel’s war', 'Sustitución en la war de este canal'),
    options: [
      {
        name: 'out',
        ...d('Player going out (name or lineup number)', 'Jugador que sale (nombre o número en la alineación)'),
        type: 3,
        required: true,
        autocomplete: true,
      },
      {
        name: 'in',
        ...d('Player coming in (User = in-game name)', 'Jugador que entra (Usuario = nombre en el juego)'),
        type: 3,
        required: true,
        max_length: 80,
      },
    ],
  },
  {
    ...base,
    name: 'stats',
    ...d(
      'Your stats (or another player’s): Lounge (MMR, avg, P.avg…) by default, or by tracks',
      'Tus estadísticas (o las de otro jugador): Lounge (MMR, media, P.avg…) por defecto, o por pistas',
    ),
    options: [
      {
        name: 'mode',
        ...d('What to show (default: Lounge)', 'Qué mostrar (por defecto, Lounge)'),
        type: 3,
        choices: [
          { name: 'Lounge (MMR, avg, P.avg…)', value: 'lounge', name_localizations: { 'es-ES': 'Lounge (MMR, media, P.avg…)', 'es-419': 'Lounge (MMR, media, P.avg…)' } },
          { name: 'Tracks', value: 'tracks', name_localizations: { 'es-ES': 'Pistas', 'es-419': 'Pistas' } },
        ],
      },
      playerOption,
      {
        name: 'season',
        ...d('Lounge: season (default: current, 0 = all)', 'Lounge: temporada (por defecto, la actual; 0 = todas)'),
        type: 4,
        min_value: 0,
        max_value: 99,
      },
      {
        name: 'design',
        ...d('Card design (default: Official)', 'Diseño de la tarjeta (por defecto, Oficial)'),
        type: 3,
        choices: DESIGN_CHOICES,
      },
      typeOption,
      {
        name: 'count',
        ...d('Tracks: how many best and worst tracks to show (default 4, max 10)', 'Pistas: cuántas mejores y peores enseñar (por defecto 4, máx. 10)'),
        type: 4,
        min_value: 1,
        max_value: 10,
      },
      {
        name: 'show',
        ...d('Tracks: best, worst or a range like 8-16 (max 10 tracks); default both', 'Pistas: best, worst o un rango como 8-16 (máx. 10 pistas); por defecto las dos'),
        type: 3,
        autocomplete: true,
        max_length: 12,
      },
    ],
  },
  {
    ...base,
    name: 'last',
    ...d('Same as /stats, but only over your last N Lounge events (or another player’s)', 'Lo mismo que /stats, pero solo de tus últimos N eventos del Lounge (o de otro jugador)'),
    options: [
      {
        name: 'count',
        ...d('How many events (default 5, no limit)', 'Cuántos eventos (por defecto 5, sin límite)'),
        type: 4,
        min_value: 1,
      },
      playerOption,
      {
        name: 'design',
        ...d('Card design (default: Official)', 'Diseño de la tarjeta (por defecto, Oficial)'),
        type: 3,
        choices: DESIGN_CHOICES,
      },
    ],
  },
  {
    ...base,
    name: 'last_list',
    ...d('Chart and table of your last Lounge events (max 15, or another player’s)', 'Gráfica y tabla de tus últimos eventos del Lounge (máx. 15, o de otro jugador)'),
    options: [
      {
        name: 'count',
        ...d('How many events (default 5, max 15)', 'Cuántos eventos (por defecto 5, máx. 15)'),
        type: 4,
        min_value: 1,
        max_value: 15,
      },
      playerOption,
      {
        name: 'design',
        ...d('Card design (default: Official)', 'Diseño de la tarjeta (por defecto, Oficial)'),
        type: 3,
        choices: DESIGN_CHOICES,
      },
    ],
  },
  {
    ...base,
    name: 'table',
    ...d(
      'Make a war table from both teams and each player’s points (sorted automatically)',
      'Crea la tabla de una war con los dos equipos y los puntos de cada jugador (se ordena sola)',
    ),
    options: [
      {
        name: 'team_1',
        ...d('Team 1: pick one or type any name or tag', 'Equipo 1: elige uno o escribe cualquier nombre o tag'),
        type: 3,
        required: true,
        autocomplete: true,
        max_length: 60,
      },
      {
        name: 'team_2',
        ...d('Team 2: pick one or type any name or tag', 'Equipo 2: elige uno o escribe cualquier nombre o tag'),
        type: 3,
        required: true,
        autocomplete: true,
        max_length: 60,
      },
    ],
  },
  {
    ...base,
    name: 'delete',
    ...d('Delete a race or the whole event of this channel (asks for confirmation)', 'Borra una carrera o todo el evento de este canal (pide confirmación)'),
    options: [
      {
        type: 1,
        name: 'race',
        ...d('Delete one race of the open event', 'Borra una carrera del evento abierto'),
        options: [{ name: 'number', ...d('Race number (1-12)', 'Número de la carrera (1-12)'), type: 4, required: true, min_value: 1, max_value: 12 }],
      },
      {
        type: 1,
        name: 'event',
        ...d('Delete this channel’s event with all its races', 'Borra el evento de este canal con todas sus carreras'),
      },
    ],
  },
  {
    ...base,
    name: 'time',
    ...d('Save your time on a track (it replaces the one you had)', 'Guarda tu tiempo en una pista (sustituye al que tuvieras)'),
    options: [
      trackOption,
      { name: 'time', ...d('Your time, e.g. 1:23.456', 'Tu tiempo, p. ej. 1:23.456'), type: 3, required: true, max_length: 20 },
      flapOption,
      nitaOption,
      { name: 'proof', ...d('Link to the proof (https://…)', 'Enlace a la prueba (https://…)'), type: 3, max_length: 300 },
    ],
  },
  {
    ...base,
    name: 'display_time',
    ...d('A time on one track: yours, another player’s or a team’s ranking', 'Un tiempo en una pista: el tuyo, el de otro jugador o el ranking de un equipo'),
    options: [trackOption, playerOption, teamTimesOption, flapOption, nitaOption],
  },
  {
    ...base,
    name: 'display_all_times',
    ...d('All your times (or another player’s); for a team, its best time on each track', 'Todos tus tiempos (o los de otro jugador); de un equipo, su mejor tiempo en cada pista'),
    options: [playerOption, teamTimesOption, flapOption, nitaOption],
  },
  {
    ...base,
    name: 'delete_time',
    ...d('Delete your time on a track (staff can delete another player’s)', 'Borra tu tiempo en una pista (el staff puede borrar el de otro jugador)'),
    options: [
      trackOption,
      { name: 'player', ...d('Another player’s time (only editors, moderators and admins)', 'El tiempo de otro jugador (solo editores, moderadores y admins)'), type: 6 },
      flapOption,
      nitaOption,
    ],
  },
  {
    ...base,
    name: 'show_ach',
    ...d('Progress on an achievement or badge (default: the one closest to its next tier)', 'Progreso en un logro o insignia (por defecto, el más cercano a su siguiente nivel)'),
    options: [
      { name: 'achievement', ...d('Achievement or badge (default: highest tier and closest to the next)', 'Logro o insignia (por defecto, el de mayor nivel y más cerca del siguiente)'), type: 3, autocomplete: true },
      playerOption,
    ],
  },
  {
    ...base,
    name: 'track',
    ...d('Your stats on one track (average, best, latest races)', 'Tus estadísticas en una pista (media, mejor posición, últimas carreras)'),
    options: [trackOption, typeOption, playerOption],
  },
  {
    ...base,
    name: 'compare',
    ...d('Compare your stats with another player’s: track by track (default) or Lounge events', 'Compara tus estadísticas con las de otro jugador: pista a pista (por defecto) o eventos del Lounge'),
    options: [
      { name: 'player', ...d('The player to compare yourself with', 'El jugador con el que compararte'), type: 6, required: true },
      {
        name: 'relation',
        ...d('Lounge: events as teammates, opponents or both (ignored in Tracks)', 'Lounge: eventos como compañeros, rivales o ambos (se ignora en Pistas)'),
        type: 3,
        required: true,
        choices: [
          { name: 'Both (default)', value: 'both', name_localizations: { 'es-ES': 'Ambos (por defecto)', 'es-419': 'Ambos (por defecto)' } },
          { name: 'Teammates', value: 'team', name_localizations: { 'es-ES': 'Compañeros de equipo', 'es-419': 'Compañeros de equipo' } },
          { name: 'Opponents', value: 'opponents', name_localizations: { 'es-ES': 'Rivales', 'es-419': 'Rivales' } },
        ],
      },
      {
        name: 'mode',
        ...d('What to compare (default: Tracks)', 'Qué comparar (por defecto, Pistas)'),
        type: 3,
        choices: [
          { name: 'Tracks', value: 'tracks', name_localizations: { 'es-ES': 'Pistas', 'es-419': 'Pistas' } },
          { name: 'Lounge (events you both played, or overall)', value: 'lounge', name_localizations: { 'es-ES': 'Lounge (eventos en los que estáis los dos, o en general)', 'es-419': 'Lounge (eventos en los que estáis los dos, o en general)' } },
        ],
      },
      eventsOption,
      typeOption,
      { name: 'design', ...d('Card design (default: Official)', 'Diseño de la tarjeta (por defecto, Oficial)'), type: 3, choices: DESIGN_CHOICES },
    ],
  },
]
