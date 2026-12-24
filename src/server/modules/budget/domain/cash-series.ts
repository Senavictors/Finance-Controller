import type { CashSeriesPoint, DateStr, DueItem } from './available.types'
import { daysBetween } from './cycle'
import { byDueDate } from './squeeze'

export function addCalendarDays(date: DateStr, days: number): DateStr {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, day + days, 12)).toISOString().slice(0, 10)
}

/**
 * Saldo projetado dia a dia, de hoje até `max(fim do ciclo, próxima renda)`. Atrasados caem em
 * hoje (o item do evento mantém o vencimento original). Dias sem evento repetem o saldo.
 */
export function buildCashSeries(input: {
  today: DateStr
  cycleEnd: DateStr
  nextIncomeDate: DateStr | null
  balanceCents: number
  floorCents: number
  items: readonly DueItem[]
}): {
  cashSeries: CashSeriesPoint[]
  minBalanceCents: number
  firstBelowFloorDate: DateStr | null
} {
  const { today, cycleEnd, nextIncomeDate, floorCents } = input
  const end = nextIncomeDate !== null && nextIncomeDate > cycleEnd ? nextIncomeDate : cycleEnd

  const eventsByDay = new Map<DateStr, DueItem[]>()
  for (const item of input.items) {
    const day = item.date < today ? today : item.date
    const list = eventsByDay.get(day)
    if (list) list.push(item)
    else eventsByDay.set(day, [item])
  }

  const cashSeries: CashSeriesPoint[] = []
  let balance = input.balanceCents
  let minBalanceCents: number | null = null
  let firstBelowFloorDate: DateStr | null = null
  const total = Math.max(0, daysBetween(today, end))
  for (let offset = 0; offset <= total; offset += 1) {
    const date = addCalendarDays(today, offset)
    const events = (eventsByDay.get(date) ?? []).sort(byDueDate)
    for (const item of events) {
      balance += item.kind === 'INFLOW' ? item.amountCents : -item.amountCents
    }
    cashSeries.push({ date, balanceCents: balance, events })
    if (minBalanceCents === null || balance < minBalanceCents) minBalanceCents = balance
    if (firstBelowFloorDate === null && balance < floorCents) firstBelowFloorDate = date
  }

  return { cashSeries, minBalanceCents: minBalanceCents ?? balance, firstBelowFloorDate }
}
