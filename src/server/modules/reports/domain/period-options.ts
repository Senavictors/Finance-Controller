/** Períodos da tela Mais > Relatórios: meses de calendário, com o período anterior de mesmo tamanho. */
import { monthBounds, shiftMonth } from '@/lib/period'

export const PERIOD_OPTIONS = [
  { key: 'mes', label: 'Este mês', months: 1, offset: 0 },
  { key: 'anterior', label: 'Mês anterior', months: 1, offset: 1 },
  { key: '3m', label: '3 meses', months: 3, offset: 0 },
  { key: '6m', label: '6 meses', months: 6, offset: 0 },
  { key: '12m', label: '12 meses', months: 12, offset: 0 },
] as const

export type PeriodKey = (typeof PERIOD_OPTIONS)[number]['key']

export const DEFAULT_PERIOD: PeriodKey = '6m'

export interface DayRange {
  from: string
  to: string
}

export interface ResolvedPeriod extends DayRange {
  key: PeriodKey
  previous: DayRange
}

const rangeOfMonths = (lastMonth: string, months: number): DayRange => ({
  from: `${shiftMonth(lastMonth, -(months - 1))}-01`,
  to: monthBounds(lastMonth).to,
})

/** `today` em `AAAA-MM-DD`; chave desconhecida cai no padrão. */
export function resolvePeriod(key: string | undefined, today: string): ResolvedPeriod {
  const option =
    PERIOD_OPTIONS.find((item) => item.key === key) ??
    PERIOD_OPTIONS.find((item) => item.key === DEFAULT_PERIOD)!
  const last = shiftMonth(today.slice(0, 7), -option.offset)
  return {
    key: option.key,
    ...rangeOfMonths(last, option.months),
    previous: rangeOfMonths(shiftMonth(last, -option.months), option.months),
  }
}
