/**
 * Resumo, saúde, sugestões e dispensadas de uma vez: cada dado é lido uma vez e a detecção roda
 * uma vez. Mesmas funções dos casos de uso individuais, logo os mesmos números.
 */
import { addDays } from '../domain/dates'
import { buildDismissed, type DismissedSuggestion } from './dismiss-suggestion'
import { HISTORY_DAYS, resolveDay, type RecurrenceInsightDeps } from './insight-ports'
import { buildHealth, type RecurrenceHealthResult } from './recurrence-health'
import {
  buildOverview,
  listOverviewObligations,
  type RecurrenceOverviewResult,
} from './recurrence-overview'
import { buildSuggestions, detectFrom, type SuggestRecurrencesResult } from './suggest-recurrences'

export interface RecurrenceInsightsResult {
  overview: RecurrenceOverviewResult
  health: RecurrenceHealthResult
  suggestions: SuggestRecurrencesResult
  dismissed: DismissedSuggestion[]
}

export async function recurrenceInsights(
  userId: string,
  deps: RecurrenceInsightDeps,
  opts: { today?: string } = {},
): Promise<RecurrenceInsightsResult> {
  const today = resolveDay(deps, opts.today)
  const [
    cycle,
    txns,
    series,
    accounts,
    categories,
    merchants,
    statements,
    loanInstallments,
    goalAccountIds,
    obligations,
    dismissals,
  ] = await Promise.all([
    deps.resolveCycle(userId, today),
    deps.reader.listTransactions(userId, { from: addDays(today, -HISTORY_DAYS) }),
    deps.series.listSeries(userId),
    deps.reader.listAccounts(userId),
    deps.reader.listCategories(userId),
    deps.reader.listMerchants(userId),
    deps.reader.listStatements(userId),
    deps.reader.listLoanInstallments(userId),
    deps.reader.listGoalAccountIds(userId),
    listOverviewObligations(userId, deps, today),
    deps.dismissals.list(userId),
  ])
  const detection = detectFrom(
    { txns, series, accounts, categories, merchants, loanInstallments },
    today,
  )
  const suggestions = buildSuggestions(detection, dismissals, today)
  return {
    overview: buildOverview(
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
      suggestions.sugestoes.length,
    ),
    health: buildHealth({ txns, series, accounts }, today),
    suggestions,
    dismissed: buildDismissed(dismissals, detection.detected),
  }
}
