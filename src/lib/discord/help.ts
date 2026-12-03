import { COMMANDS } from './commands.js'
import { msg, type BotLang } from './messages.js'
import type { Embed, EmbedField } from './types.js'

/** /help: la lista de comandos sale de commands.ts, así que nunca se desincroniza de lo que se registra. */

type OptionDef = {
  name: string
  type: number
  description: string
  description_localizations?: Record<string, string>
  required?: boolean
  options?: OptionDef[]
}
type CommandDef = OptionDef

const SUBCOMMAND = 1
const FIELD_MAX = 1024
const COLOR_HELP = 0xffd500

/** A qué bloque del /help pertenece cada comando */
const GROUPS = {
  record: ['register', 'event', 'race', 'fix', 'sub', 'delete'],
  stats: ['stats', 'last', 'last_list', 'show_ach', 'track', 'compare'],
  times: ['time', 'display_time', 'display_all_times', 'delete_time'],
  other: ['table', 'help'],
} as const

const HELP_GROUP_KEY = { record: 'helpGroupRecord', stats: 'helpGroupStats', times: 'helpGroupTimes', other: 'helpGroupOther' } as const

const text = (o: OptionDef, lang: BotLang) => (lang === 'es' ? (o.description_localizations?.['es-ES'] ?? o.description) : o.description)

/** `<obligatoria>` y `[opcional]` */
const usage = (o: OptionDef) =>
  (o.options ?? [])
    .filter((x) => x.type !== SUBCOMMAND)
    .map((x) => (x.required ? `<${x.name}>` : `[${x.name}]`))
    .join(' ')

function lines(command: CommandDef, lang: BotLang): string[] {
  const subs = (command.options ?? []).filter((o) => o.type === SUBCOMMAND)
  if (subs.length === 0) return [`**/${command.name}** ${usage(command)}`.trimEnd() + `\n${text(command, lang)}`]
  return subs.map((s) => `**/${command.name} ${s.name}** ${usage(s)}`.trimEnd() + `\n${text(s, lang)}`)
}

export function helpEmbed(lang: BotLang, siteUrl: string): Embed {
  const all = COMMANDS as unknown as CommandDef[]
  const fields: EmbedField[] = (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((group) => ({
    name: msg(lang, HELP_GROUP_KEY[group]),
    value: GROUPS[group]
      .flatMap((name) => all.filter((c) => c.name === name).flatMap((c) => lines(c, lang)))
      .join('\n\n')
      .slice(0, FIELD_MAX),
  }))
  return {
    title: msg(lang, 'helpTitle'),
    description: msg(lang, 'helpIntro', { site: siteUrl }),
    url: siteUrl,
    color: COLOR_HELP,
    fields,
    footer: { text: msg(lang, 'helpFooter') },
  }
}
