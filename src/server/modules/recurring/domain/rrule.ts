/**
 * Subset próprio e puro da RRULE (RFC 5545), para séries recorrentes (ADR-020):
 * `FREQ` (DAILY, WEEKLY, MONTHLY, YEARLY), `INTERVAL`, `BYDAY` (sem ordinais), `BYMONTHDAY`
 * (inclui negativos), `BYMONTH`, `BYSETPOS`, `COUNT`, `UNTIL` (inclusivo). Tudo o mais é
 * rejeitado com `InvalidRRuleError`.
 *
 * Semântica: a semana começa na segunda (`WKST=MO`, padrão da RFC); datas inexistentes são
 * puladas como na RFC (o ajuste de 29/30/31 fica em `buildMonthlyRRule`/`clampShortMonths`);
 * `dtstart` só é ocorrência se casar com a regra; `COUNT` conta a partir de `dtstart`.
 * Datas `YYYY-MM-DD`, aritmética em UTC.
 */
import { fromIsoDate, isIsoDate, minIso, toIsoDate } from './dates'
import { RecurringError } from './errors'

export class InvalidRRuleError extends RecurringError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('RECURRING_INVALID_RRULE', message, details)
    this.name = 'InvalidRRuleError'
  }
}

export type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'

export interface ParsedRRule {
  freq: Frequency
  interval: number
  /** 0 = domingo ... 6 = sábado. */
  byDay: number[]
  byMonthDay: number[]
  byMonth: number[]
  bySetPos: number[]
  count: number | null
  /** `YYYY-MM-DD`, inclusivo. */
  until: string | null
}

const FREQUENCIES: readonly string[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const DAY_MS = 86_400_000

function intValue(part: string, raw: string, min: number, max: number): number {
  if (!/^[+-]?\d+$/.test(raw)) throw new InvalidRRuleError(`${part} inválido.`, { part })
  const value = Number(raw)
  if (value < min || value > max) {
    throw new InvalidRRuleError(`${part} fora do intervalo.`, { part })
  }
  return value
}

function intList(part: string, raw: string, min: number, max: number): number[] {
  return [
    ...new Set(
      raw.split(',').map((item) => {
        const value = intValue(part, item, min, max)
        if (value === 0) throw new InvalidRRuleError(`${part} não aceita zero.`, { part })
        return value
      }),
    ),
  ]
}

function untilValue(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})(T\d{6}Z?)?$/.exec(raw)
  const iso = match ? `${match[1]}-${match[2]}-${match[3]}` : ''
  if (!isIsoDate(iso)) throw new InvalidRRuleError('UNTIL inválido.', { part: 'UNTIL' })
  return iso
}

export function parseRRule(rrule: string): ParsedRRule {
  const body = rrule
    .trim()
    .toUpperCase()
    .replace(/^RRULE:/, '')
  if (body === '') throw new InvalidRRuleError('RRULE vazia.')

  const parts = new Map<string, string>()
  for (const chunk of body.split(';')) {
    if (chunk === '') continue
    const [name, value, ...rest] = chunk.split('=')
    if (!name || !value || rest.length > 0) throw new InvalidRRuleError('RRULE malformada.')
    if (parts.has(name)) throw new InvalidRRuleError(`${name} repetido.`, { part: name })
    parts.set(name, value)
  }

  const freq = parts.get('FREQ')
  if (!freq || !FREQUENCIES.includes(freq)) {
    throw new InvalidRRuleError('FREQ ausente ou não suportado.', { part: 'FREQ' })
  }

  const parsed: ParsedRRule = {
    freq: freq as Frequency,
    interval: 1,
    byDay: [],
    byMonthDay: [],
    byMonth: [],
    bySetPos: [],
    count: null,
    until: null,
  }

  for (const [name, value] of parts) {
    switch (name) {
      case 'FREQ':
        break
      case 'INTERVAL':
        parsed.interval = intValue(name, value, 1, 1000)
        break
      case 'BYDAY':
        parsed.byDay = [
          ...new Set(
            value.split(',').map((item) => {
              const index = WEEKDAYS.indexOf(item)
              if (index < 0) throw new InvalidRRuleError('BYDAY inválido.', { part: name })
              return index
            }),
          ),
        ]
        break
      case 'BYMONTHDAY':
        parsed.byMonthDay = intList(name, value, -31, 31)
        break
      case 'BYMONTH':
        parsed.byMonth = intList(name, value, 1, 12)
        break
      case 'BYSETPOS':
        parsed.bySetPos = intList(name, value, -366, 366)
        break
      case 'COUNT':
        parsed.count = intValue(name, value, 1, 10_000)
        break
      case 'UNTIL':
        parsed.until = untilValue(value)
        break
      default:
        throw new InvalidRRuleError(`Parte não suportada: ${name}.`, { part: name })
    }
  }

  if (parsed.count !== null && parsed.until !== null) {
    throw new InvalidRRuleError('COUNT e UNTIL não podem ser usados juntos.')
  }
  if (parsed.freq === 'WEEKLY' && parsed.byMonthDay.length > 0) {
    throw new InvalidRRuleError('BYMONTHDAY não se aplica a FREQ=WEEKLY.')
  }
  if (
    parsed.bySetPos.length > 0 &&
    parsed.byDay.length + parsed.byMonthDay.length + parsed.byMonth.length === 0
  ) {
    throw new InvalidRRuleError('BYSETPOS exige outra parte BY.')
  }
  return parsed
}

function utc(year: number, monthIndex: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndex, day, 12))
}

function monthLength(year: number, monthIndex: number): number {
  return utc(year, monthIndex + 1, 0).getUTCDate()
}

function matchesMonthDay(date: Date, byMonthDay: number[]): boolean {
  if (byMonthDay.length === 0) return true
  const day = date.getUTCDate()
  const length = monthLength(date.getUTCFullYear(), date.getUTCMonth())
  return byMonthDay.some((d) => (d > 0 ? d === day : length + d + 1 === day))
}

function matchesFilters(date: Date, rule: ParsedRRule): boolean {
  return (
    (rule.byMonth.length === 0 || rule.byMonth.includes(date.getUTCMonth() + 1)) &&
    (rule.byDay.length === 0 || rule.byDay.includes(date.getUTCDay())) &&
    matchesMonthDay(date, rule.byMonthDay)
  )
}

/** Dias de um mês que satisfazem a regra (`fallbackDay`: dia do `dtstart`). */
function daysOfMonth(
  year: number,
  monthIndex: number,
  rule: ParsedRRule,
  fallbackDay: number,
): Date[] {
  const length = monthLength(year, monthIndex)
  const useFallback = rule.byMonthDay.length === 0 && rule.byDay.length === 0
  const days: Date[] = []
  for (let day = 1; day <= length; day += 1) {
    if (useFallback && day !== fallbackDay) continue
    const date = utc(year, monthIndex, day)
    if (matchesFilters(date, rule)) days.push(date)
  }
  return days
}

/** Candidatas (ordenadas) do período `k` e o primeiro dia do período. */
function period(rule: ParsedRRule, start: Date, k: number): { begin: Date; dates: Date[] } {
  const step = k * rule.interval
  const year = start.getUTCFullYear()
  const monthIndex = start.getUTCMonth()
  const day = start.getUTCDate()

  if (rule.freq === 'DAILY') {
    const date = utc(year, monthIndex, day + step)
    return { begin: date, dates: matchesFilters(date, rule) ? [date] : [] }
  }
  if (rule.freq === 'WEEKLY') {
    const monday = start.getTime() - ((start.getUTCDay() + 6) % 7) * DAY_MS + step * 7 * DAY_MS
    const byDay = rule.byDay.length > 0 ? rule.byDay : [start.getUTCDay()]
    const dates = Array.from({ length: 7 }, (_, i) => new Date(monday + i * DAY_MS)).filter(
      (date) => matchesFilters(date, { ...rule, byDay }),
    )
    return { begin: new Date(monday), dates }
  }
  if (rule.freq === 'MONTHLY') {
    const begin = utc(year, monthIndex + step, 1)
    return {
      begin,
      dates: daysOfMonth(begin.getUTCFullYear(), begin.getUTCMonth(), rule, day),
    }
  }
  const targetYear = year + step
  let months = rule.byMonth
  if (months.length === 0) {
    const allMonths = rule.byMonthDay.length > 0 || rule.byDay.length > 0
    months = allMonths ? Array.from({ length: 12 }, (_, i) => i + 1) : [monthIndex + 1]
  }
  const dates = [...months]
    .sort((a, b) => a - b)
    .flatMap((month) => daysOfMonth(targetYear, month - 1, rule, day))
  return { begin: utc(targetYear, 0, 1), dates }
}

function applySetPos(dates: Date[], positions: number[]): Date[] {
  if (positions.length === 0) return dates
  const picked = positions
    .map((pos) => dates[pos > 0 ? pos - 1 : dates.length + pos])
    .filter((date): date is Date => date !== undefined)
  return [...new Set(picked)].sort((a, b) => a.getTime() - b.getTime())
}

/** Ocorrências em `[from, to]` (inclusive), em ordem crescente. */
export function expandRRule(
  input: { rrule: string; dtstart: string; until?: string | null },
  from: string,
  to: string,
): string[] {
  const rule = parseRRule(input.rrule)
  const start = fromIsoDate(input.dtstart)
  fromIsoDate(from)
  fromIsoDate(to)

  let end = to
  if (rule.until !== null) end = minIso(end, rule.until)
  if (input.until) end = minIso(end, input.until)

  const result: string[] = []
  let produced = 0
  for (let k = 0; ; k += 1) {
    const { begin, dates } = period(rule, start, k)
    if (toIsoDate(begin) > end) return result
    for (const date of applySetPos(dates, rule.bySetPos)) {
      const iso = toIsoDate(date)
      if (iso < input.dtstart) continue
      if (iso > end || (rule.count !== null && produced >= rule.count)) return result
      produced += 1
      if (iso >= from) result.push(iso)
    }
  }
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i)
}

/**
 * Regra mensal correta para qualquer dia: 29, 30 e 31 usam `BYSETPOS=-1` sobre `28..d`, caindo
 * no último dia disponível em meses curtos (RN-04).
 */
export function buildMonthlyRRule(dayOfMonth: number | 'LAST'): string {
  if (dayOfMonth === 'LAST') return 'FREQ=MONTHLY;BYMONTHDAY=-1'
  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
    throw new InvalidRRuleError('Dia do mês deve estar entre 1 e 31.')
  }
  if (dayOfMonth <= 28) return `FREQ=MONTHLY;BYMONTHDAY=${dayOfMonth}`
  return `FREQ=MONTHLY;BYMONTHDAY=${range(28, dayOfMonth).join(',')};BYSETPOS=-1`
}

/**
 * ADR-020 / RN-04: uma série mensal (ou anual de um único mês) em dia 29, 30 ou 31 nunca pula
 * mês. Reescreve `BYMONTHDAY=31` (ou o dia implícito do `dtstart`) para a forma com
 * `BYSETPOS=-1`. Regras que já usam `BYDAY`, `BYSETPOS`, negativos ou vários dias ficam como
 * estão. Devolve a própria string quando não há o que ajustar.
 */
export function clampShortMonths(rrule: string, dtstart: string): string {
  const rule = parseRRule(rrule)
  if (rule.byDay.length > 0 || rule.bySetPos.length > 0 || rule.byMonthDay.length > 1) return rrule
  const startDay = fromIsoDate(dtstart).getUTCDate()
  const day = rule.byMonthDay[0] ?? startDay
  if (day < 29) return rrule

  let month: number | null = null
  if (rule.freq === 'YEARLY') {
    if (rule.byMonth.length > 1 || (rule.byMonth.length === 0 && rule.byMonthDay.length > 0)) {
      return rrule
    }
    month = rule.byMonth[0] ?? fromIsoDate(dtstart).getUTCMonth() + 1
  } else if (rule.freq !== 'MONTHLY') {
    return rrule
  }

  const parts = [`FREQ=${rule.freq}`]
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`)
  if (month !== null) parts.push(`BYMONTH=${month}`)
  else if (rule.byMonth.length > 0) parts.push(`BYMONTH=${rule.byMonth.join(',')}`)
  parts.push(`BYMONTHDAY=${range(28, day).join(',')}`, 'BYSETPOS=-1')
  if (rule.count !== null) parts.push(`COUNT=${rule.count}`)
  if (rule.until !== null) parts.push(`UNTIL=${rule.until.replace(/-/g, '')}`)
  return parts.join(';')
}
