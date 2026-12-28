import { addDays } from '../domain/dates'
import type { RecurrenceAccount, RecurrenceTxn } from '../domain/recurrence-data'
import { seriesHealth, type SeriesHealth } from '../domain/series-health'
import {
  HISTORY_DAYS,
  resolveDay,
  toRecurrenceSeries,
  type RecurrenceInsightDeps,
} from './insight-ports'
import type { SeriesRecord } from './ports'

export type SeriesHealthView = SeriesHealth & { conta: string }

export interface RecurrenceHealthResult {
  hoje: string
  recorrencias: SeriesHealthView[]
}

export function buildHealth(
  data: {
    txns: readonly RecurrenceTxn[]
    series: readonly SeriesRecord[]
    accounts: readonly RecurrenceAccount[]
  },
  today: string,
): RecurrenceHealthResult {
  const names = new Map(data.accounts.map((a) => [a.id, a.name]))
  return {
    hoje: today,
    recorrencias: seriesHealth({
      today,
      txns: data.txns,
      series: data.series.map(toRecurrenceSeries),
    }).map((item) => ({ ...item, conta: names.get(item.contaId) ?? '' })),
  }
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
  return buildHealth({ txns, series, accounts }, today)
}
