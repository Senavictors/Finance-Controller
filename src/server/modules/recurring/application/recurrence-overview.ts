/** O cálculo único do resumo das recorrências: tela e `resumo_das_recorrencias` usam este. */
import { buildCycleOverview, type CycleOverview } from '../domain/cycle-overview'
import { addDays, fromIsoDate } from '../domain/dates'
import {
  HISTORY_DAYS,
  resolveDay,
  toRecurrenceSeries,
  type RecurrenceInsightDeps,
} from './insight-ports'
import { suggestRecurrences } from './suggest-recurrences'

export interface RecurrenceOverviewResult extends CycleOverview {
  /** = `totalDeGastos.faltaCents`. */
  oQueFaltaPagarCents: number
  sugestoesCount: number
}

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
      // Treze meses: a janela inteira do peso por mês.
      deps.listDebtObligations(userId, {
        until: fromIsoDate(addDays(today, 400)),
        now: fromIsoDate(today),
      }),
      suggestRecurrences(userId, deps, { today }),
    ])
  const overview = buildCycleOverview({
    today,
    cycle,
    series: series.map(toRecurrenceSeries),
    txns,
    accounts,
    statements,
    loanInstallments,
    amountDueNow: new Map(obligations.map((o) => [`${o.loanId}#${o.number}`, o.amountDueNow])),
    goalAccountIds,
  })
  return {
    ...overview,
    oQueFaltaPagarCents: overview.totalDeGastos.faltaCents,
    sugestoesCount: found.sugestoes.length,
  }
}
