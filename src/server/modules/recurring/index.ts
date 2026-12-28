/**
 * API pública do módulo `recurring` (séries, previstos, matching, atrasados; FC2-F3-01). Não
 * importa `@/server/db`: seguro em testes. A instância ligada ao Prisma está em
 * `./infra/default-deps` (`getRecurringDeps()`). Documentação: `docs/domain/recorrencias.md`.
 */
export {
  createSeries,
  type CreateSeriesInput,
  type SeriesResult,
} from './application/create-series'
export { updateSeries, type UpdateSeriesInput } from './application/update-series'
export { deactivateSeries } from './application/deactivate-series'
export { materializeSeries } from './application/materialize-series'
export { runDailyJob, type DailyJobResult } from './application/run-daily-job'
export { applyMatch, type ApplyMatchResult } from './application/apply-match'
export {
  adoptOccurrence,
  matchIncomingTransaction,
  type MatchCandidateView,
  type MatchIncomingResult,
} from './application/match-incoming-transaction'
export { isAwaitingRealCharge } from './application/shared'
export { listOutstanding, type OutstandingItem } from './application/list-outstanding'
export { listSeries, type SeriesView } from './application/list-series'
export { confirmPlanned, type ConfirmPlannedInput } from './application/confirm-planned'
export type { RecurringDeps, SeriesRecord, SeriesRepository } from './application/ports'
export type { SyncResult } from './application/shared'

export {
  InvalidRRuleError,
  buildMonthlyRRule,
  clampShortMonths,
  expandRRule,
  parseRRule,
  type ParsedRRule,
} from './domain/rrule'
export {
  MATERIALIZATION_HORIZON_DAYS,
  planMaterialization,
  seriesOccurrences,
} from './domain/materialize'
export { matchPlanned, type MatchDecision } from './domain/match-planned'
export { daysOverdue, isOutstanding, selectOutstanding } from './domain/outstanding'
export { SERIES_KINDS, type SeriesKind } from './domain/series'
export { RecurringError, isRecurringError, type RecurringErrorCode } from './domain/errors'

// ---- análises (FC2-EX-24): sugestões, dispensa, saúde das séries e resumo --------------
export {
  suggestRecurrences,
  type SuggestionView,
  type SuggestRecurrencesResult,
} from './application/suggest-recurrences'
export {
  dismissSuggestion,
  listDismissedSuggestions,
  undoDismissal,
  type DismissedSuggestion,
} from './application/dismiss-suggestion'
export {
  recurrenceHealth,
  type RecurrenceHealthResult,
  type SeriesHealthView,
} from './application/recurrence-health'
export {
  recurrenceOverview,
  type RecurrenceOverviewResult,
} from './application/recurrence-overview'
export {
  recurrenceInsights,
  type RecurrenceInsightsResult,
} from './application/recurrence-insights'
export type {
  Dismissal,
  DismissalRepository,
  RecurrenceInsightDeps,
  RecurrenceReader,
} from './application/insight-ports'
export type {
  Periodicity,
  RecurrenceSuggestion,
  SuggestionOccurrence,
} from './domain/detect-recurrences'
export type { KnownReason, MatchedCommitment } from './domain/known-commitments'
export type { HealthStatus, SeriesHealth } from './domain/series-health'
export type {
  CycleOverview,
  Ending,
  ItemStatus,
  MonthlyWeight,
  OverviewGroup,
  OverviewGroupKey,
  OverviewItem,
  OverviewTotals,
} from './domain/cycle-overview'
