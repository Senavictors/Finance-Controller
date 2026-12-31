/**
 * API pública do módulo `budget` (FC2-F3-03; ADR-021, ADR-022) para outros módulos de servidor
 * (engine Disponível F3-02, telas F3-04/F3-05, bot e MCP). Não importa `@/server/db`: use
 * `getBudgetDeps()` de `./infra/default-deps` na borda; testes usam o repositório em memória.
 * Documentação: `docs/domain/flex.md`.
 */

// ---- use-cases -----------------------------------------------------------------------
export { getFlex, type FlexCategoryView, type FlexView } from './application/get-flex'
export {
  getBudgetCycle,
  type BudgetCycleView,
  type BudgetLineView,
} from './application/get-budget-cycle'
export { upsertBudgetCycle, type UpsertBudgetCycleInput } from './application/upsert-budget-cycle'
export { upsertBudgetLine, type UpsertBudgetLineInput } from './application/upsert-budget-line'
export { removeBudgetLine } from './application/remove-budget-line'
export { INHERITED_LINE_PREFIX } from './application/cycle-inheritance'
export {
  getPlan,
  type PlanAccount,
  type PlanCategory,
  type PlanDebt,
  type PlanDeps,
  type PlanFlex,
  type PlanFlexCategory,
  type PlanIncomeEvent,
  type PlanIncomeReader,
  type PlanLimit,
  type PlanLimits,
  type PlanSeries,
  type PlanSource,
  type PlanView,
  type PlanWatch,
} from './application/get-plan'
export type { BudgetAssumption, BudgetAssumptionCode } from './application/shared'

export {
  AVAILABLE_ACCOUNT_TYPES,
  getAvailable,
  type AvailableView,
  type OutstandingDueItem,
} from './application/get-available'

// ---- portas --------------------------------------------------------------------------
export type {
  AvailableDeps,
  AvailableReader,
  BudgetCategory,
  CashAccountRow,
  BudgetCycleRecord,
  BudgetDeps,
  BudgetLineRecord,
  BudgetRepository,
  BudgetSettings,
  IncomeRulesReader,
} from './application/ports'

// ---- domínio puro --------------------------------------------------------------------
export {
  computeAvailable,
  type AvailableInput,
  type AvailableResult,
  type CashAccount,
  type CashSeriesPoint,
  type DateStr,
  type DueItem,
  type SqueezeResult,
} from './domain/available'
export { computeSqueeze } from './domain/squeeze'
export {
  computeAllocation,
  type AllocationInput,
  type AllocationKey,
  type AllocationResult,
} from './domain/allocation'
export {
  computeLivingCost,
  type LivingCostInput,
  type LivingCostResult,
} from './domain/living-cost'
export { buildCashSeries } from './domain/cash-series'
export {
  buildDueItems,
  type InstallmentRef,
  type ObligationDue,
  type PlannedRow,
  type StatementDue,
} from './domain/due-items'
export {
  BUDGET_TIME_ZONE,
  calendarDayInZone,
  cyclePosition,
  daysBetween,
  resolveCycle,
  type CycleConfig,
  type CycleMode,
  type CycleWindow,
  type ResolvedCycle,
} from './domain/cycle'
export { computeFlex, limitStatus, type FlexOptions } from './domain/flex'
export {
  computeLimits,
  uncoveredLimitsCents,
  LEISURE_CATEGORY_KEY,
  REST_LIMIT_KEY,
  REST_LIMIT_LABEL,
  REST_LIMIT_LABEL_WITH_LEISURE,
  type LimitsInput,
  type LimitsResult,
  type SpendingLimit,
} from './domain/limits'
export {
  explainFlexSuggestion,
  suggestFlex,
  type FlexSuggestion,
  type SuggestFlexInput,
} from './domain/suggest-flex'
export { monthlyProvision, totalMonthlyProvision } from './domain/non-monthly'
export { categoryBuckets, watchlistsFromLines } from './domain/buckets'
export { toFlexTx, toFlexTxs, type BudgetLedgerRow } from './domain/ledger-rows'
export {
  BUDGET_ERROR_CODES,
  BudgetError,
  isBudgetError,
  type BudgetErrorCode,
} from './domain/errors'
export {
  BUDGET_BUCKETS,
  type BudgetBucket,
  type FlexCategoryResult,
  type FlexInput,
  type FlexInputTx,
  type FlexResult,
  type FlexStatus,
  type FlexWatchlist,
  type FlexWatchResult,
} from './domain/types'
