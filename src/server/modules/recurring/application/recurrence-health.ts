import { addDays } from '../domain/dates'
import { seriesHealth, type SeriesHealth } from '../domain/series-health'
import {
  HISTORY_DAYS,
  resolveDay,
  toRecurrenceSeries,
  type RecurrenceInsightDeps,
} from './insight-ports'

export type SeriesHealthView = SeriesHealth & { conta: string }

export interface RecurrenceHealthResult {
  hoje: string
  recorrencias: SeriesHealthView[]
}

export async function recurrenceHealth(
  userId: string,
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<RecurrenceHealthResult> {
  const today = resolveDay(deps, opts.today)
  const [txns, series, accounts] = await Promise.all([
    deps.reader.listTransactions(userId, { from: addDays(today, -HISTORY_DAYS) }),
    deps.series.listSeries(userId),
    deps.reader.listAccounts(userId),
  ])
  const names = new Map(accounts.map((a) => [a.id, a.name]))
  return {
    hoje: today,
    recorrencias: seriesHealth({ today, txns, series: series.map(toRecurrenceSeries) }).map(
      (item) => ({ ...item, conta: names.get(item.contaId) ?? '' }),
    ),
  }
}
