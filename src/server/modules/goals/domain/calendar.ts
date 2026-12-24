/** Datas de calendário de metas: sempre meio-dia UTC, sem depender do fuso do processo. */

export const BUSINESS_TIME_ZONE = 'America/Sao_Paulo'

export function calendarDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0))
}

export function isCalendarDate(value: Date): boolean {
  return (
    !Number.isNaN(value.getTime()) && value.getTime() % 86_400_000 === 43_200_000 // 12:00Z
  )
}

/** Dia de calendário de `now` em São Paulo, como meio-dia UTC. */
export function businessDay(now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return calendarDate(pick('year'), pick('month'), pick('day'))
}

/** Soma meses preservando o dia, preso ao último dia do mês (31/jan + 1 = 28/fev). */
export function addMonthsClamped(date: Date, months: number): Date {
  const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + months
  const year = Math.floor(total / 12)
  const month = total - year * 12 + 1
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return calendarDate(year, month, Math.min(date.getUTCDate(), lastDay))
}

/** Meses COMPLETOS de `from` até `to` (0 se `to` não passa de um mês depois ou é anterior). */
export function fullMonthsBetween(from: Date, to: Date): number {
  let months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth())
  if (months > 0 && addMonthsClamped(from, months).getTime() > to.getTime()) months -= 1
  return Math.max(0, months)
}

export function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}
