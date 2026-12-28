/** O cálculo único do resumo das recorrências: tela e `resumo_das_recorrencias` usam este. */
import type { DebtObligation } from '@/server/modules/debts'

import { buildCycleOverview, type CycleOverview } from '../domain/cycle-overview'
import { addDays, fromIsoDate } from '../domain/dates'
import type {
  RecurrenceAccount,
  RecurrenceLoanInstallment,
  RecurrenceStatement,
  RecurrenceTxn,
} from '../domain/recurrence-data'
import {
  HISTORY_DAYS,
  resolveDay,
  toRecurrenceSeries,
  type RecurrenceInsightDeps,
} from './insight-ports'
import type { SeriesRecord } from './ports'
import { suggestRecurrences } from './suggest-recurrences'

export interface RecurrenceOverviewResult extends CycleOverview {
  /** = `totalDeGastos.faltaCents`. */
  oQueFaltaPagarCents: number
  sugestoesCount: number
}

export interface OverviewData {
  cycle: { start: string; end: string }
  txns: readonly RecurrenceTxn[]
  series: readonly SeriesRecord[]
  accounts: readonly RecurrenceAccount[]
  statements: readonly RecurrenceStatement[]
  loanInstallments: readonly RecurrenceLoanInstallment[]
  goalAccountIds: readonly string[]
  obligations: readonly DebtObligation[]
}

export function buildOverview(
  { series, obligations, ...data }: OverviewData,
  today: string,
  sugestoesCount: number,
): RecurrenceOverviewResult {
  const overview = buildCycleOverview({
    ...data,
    today,
    series: series.map(toRecurrenceSeries),
    amountDueNow: new Map(obligations.map((o) => [`${o.loanId}#${o.number}`, o.amountDueNow])),
  })
  return {
    ...overview,
    oQueFaltaPagarCents: overview.totalDeGastos.faltaCents,
    sugestoesCount,
  }
}

/** Parcelas de dívida em aberto, com encargos, na janela do peso por mês (treze meses). */
export const listOverviewObligations = (
  userId: string,
  deps: RecurrenceInsightDeps,
  today: string,
) =>
  deps.listDebtObligations(userId, {
    until: fromIsoDate(addDays(today, 400)),
    now: fromIsoDate(today),
  })

export async function recurrenceOverview(
  userId: string,
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<RecurrenceOverviewResult> {
  const today = resolveDay(deps, opts.today)
  const cycle = await deps.resolveCycle(userId, today)
  const [txns, series, accounts, statements, loanInstallments, goalAccountIds, obligations, found] =
    await Promise.all([
      deps.reader.listTransactions(userId, { from: addDays(today, -HISTORY_DAYS) }),
      deps.series.listSeries(userId),
      deps.reader.listAccounts(userId),
      deps.reader.listStatements(userId),
      deps.reader.listLoanInstallments(userId),
      deps.reader.listGoalAccountIds(userId),
      listOverviewObligations(userId, deps, today),
      suggestRecurrences(userId, deps, { today }),
    ])
  return buildOverview(
    {
      cycle,
      txns,
      series,
      accounts,
      statements,
      loanInstallments,
      goalAccountIds,
      obligations,
    },
    today,
    found.sugestoes.length,
  )
}
