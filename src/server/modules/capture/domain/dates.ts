/**
 * Datas de calendário como strings `YYYY-MM-DD` (RN-05 a RN-07). `Date.UTC` ao meio-dia só
 * internamente: nada depende do fuso do ambiente.
 */
import type { Token } from './normalize'

/** RN-05: até quantos dias no futuro um `dd/mm` sem ano ainda vale. */
const FUTURE_WINDOW_DAYS = 31
const DAY_MS = 86_400_000

const RELATIVE: Record<string, number> = { hoje: 0, ontem: -1, anteontem: -2, amanha: 1 }
const WEEKDAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado']
const WEEKDAY = /^(domingo|segunda|terca|quarta|quinta|sexta|sabado)(-feira)?$/
const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/
const DAY_NUMBER = /^\d{1,2}$/

/** Instante (meio-dia UTC) da data, ou null se ela não existe no calendário. */
function toTime(year: number, month: number, day: number): number | null {
  const date = new Date(Date.UTC(2000, 0, 1, 12))
  date.setUTCFullYear(year, month - 1, day)
  const exists = date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return exists ? date.getTime() : null
}

function toIso(time: number): string {
  return new Date(time).toISOString().slice(0, 10)
}

function parseIso(value: string): { year: number; month: number; time: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const time = toTime(year, month, day)
  return time === null ? null : { year, month, time }
}

/**
 * Resolve uma expressão já normalizada (`ontem`, `15/09`, `sexta`, `dia 31`).
 * Devolve null quando a data não existe ou a expressão não é uma data.
 */
export function resolveDate(expression: string, today: string): string | null {
  const now = parseIso(today)
  if (!now) return null

  if (Object.hasOwn(RELATIVE, expression)) return toIso(now.time + RELATIVE[expression] * DAY_MS)

  const weekday = WEEKDAY.exec(expression)
  if (weekday) {
    const current = new Date(now.time).getUTCDay()
    const back = (current - WEEKDAYS.indexOf(weekday[1]) + 7) % 7 || 7
    return toIso(now.time - back * DAY_MS)
  }

  if (expression.startsWith('dia ')) {
    const day = Number(expression.slice(4))
    // Volta mês a mês até um que tenha o dia N e não esteja no futuro (RN-05).
    for (let back = 0; back <= 12; back++) {
      const index = now.year * 12 + (now.month - 1) - back
      const time = toTime(Math.floor(index / 12), (index % 12) + 1, day)
      if (time !== null && time <= now.time) return toIso(time)
    }
    return null
  }

  const slash = SLASH_DATE.exec(expression)
  if (!slash) return null
  const day = Number(slash[1])
  const month = Number(slash[2])
  if (slash[3] !== undefined) {
    const year = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3])
    const time = year >= 1900 ? toTime(year, month, day) : null
    return time === null ? null : toIso(time)
  }
  const limit = now.time + FUTURE_WINDOW_DAYS * DAY_MS
  for (const year of [now.year + 1, now.year, now.year - 1]) {
    const time = toTime(year, month, day)
    if (time !== null && time <= limit) return toIso(time)
  }
  return null
}

export type DateMatch = { from: number; to: number; expression: string }

/** Primeira expressão de data entre os tokens livres. */
export function findDate(tokens: Token[], free: (i: number) => boolean): DateMatch | null {
  const core = (i: number): string | null => (i < tokens.length && free(i) ? tokens[i].core : null)

  for (let i = 0; i < tokens.length; i++) {
    const word = core(i)
    if (word === null) continue
    if (Object.hasOwn(RELATIVE, word) || SLASH_DATE.test(word)) {
      return { from: i, to: i, expression: word }
    }
    if (WEEKDAY.test(word)) {
      const to = core(i + 1) === 'feira' ? i + 1 : i
      return { from: i, to, expression: word }
    }
    const next = core(i + 1)
    if (word === 'dia' && next !== null) {
      if (DAY_NUMBER.test(next)) return { from: i, to: i + 1, expression: `dia ${next}` }
      // `dia 31/10`: a palavra sai junto com a data.
      if (SLASH_DATE.test(next)) return { from: i, to: i + 1, expression: next }
    }
  }
  return null
}
