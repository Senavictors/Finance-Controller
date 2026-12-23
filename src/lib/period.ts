/** Períodos de calendário no fuso de negócio. Datas como texto `AAAA-MM-DD`; meses `AAAA-MM`. */

export const BUSINESS_TIME_ZONE = 'America/Sao_Paulo'

const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]
const WEEKDAYS = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.']

/** Hoje em São Paulo, `AAAA-MM-DD`. */
export function todayInBusinessZone(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE }).format(now)
}

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

export function shiftMonth(month: string, delta: number): string {
  const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + delta
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** Primeiro e último dia do mês. */
export function monthBounds(month: string): { from: string; to: string } {
  const year = Number(month.slice(0, 4))
  const monthNumber = Number(month.slice(5, 7))
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

export function monthLabel(month: string, opts: { year?: boolean; short?: boolean } = {}): string {
  const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? month
  const label = opts.short ? name.slice(0, 3) : name
  return opts.year ? `${label} de ${month.slice(0, 4)}` : label
}

/** `seg., 22 de dezembro`. */
export function dayLabel(day: string): string {
  const date = new Date(`${day}T12:00:00.000Z`)
  return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} de ${MONTHS[date.getUTCMonth()]}`
}

/** `22/12`. */
export function shortDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`
}

export function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1)
}
