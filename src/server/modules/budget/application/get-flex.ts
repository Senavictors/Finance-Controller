import { categoryBuckets, watchlistsFromLines } from '../domain/buckets'
import type { CycleMode, ResolvedCycle } from '../domain/cycle'
import { computeFlex } from '../domain/flex'
import { toFlexTxs } from '../domain/ledger-rows'
import { computeLimits, type LimitsResult } from '../domain/limits'
import type { BudgetBucket, FlexResult } from '../domain/types'
import { getBudgetCycle } from './get-budget-cycle'
import type { BudgetCategory, BudgetDeps } from './ports'
import type { BudgetAssumption } from './shared'

export type FlexCategoryView = BudgetCategory & { bucket: BudgetBucket }

/** `FlexResult` mais o contexto que a UI e a engine Disponível precisam. */
export interface FlexView extends FlexResult {
  today: string
  cycle: ResolvedCycle
  mode: CycleMode
  isVirtual: boolean
  inheritedFrom: string | null
  cushionCents: number
  fixedPlannedCents: number
  nonMonthlyProvisionCents: number
  /** Categorias de despesa ativas, mais as arquivadas que aparecem no resultado. */
  categories: FlexCategoryView[]
  assumptions: BudgetAssumption[]
  /** Limites separados do ciclo (FC2-EX-38). */
  limits: LimitsResult
}

export async function getFlex(
  userId: string,
  input: { today: string },
  deps: BudgetDeps,
): Promise<FlexView> {
  const budget = await getBudgetCycle(userId, input, deps)
  const window = { start: budget.cycle.start, end: budget.cycle.end }
  const [categories, rows] = await Promise.all([
    deps.repo.listExpenseCategories(userId),
    deps.repo.listCycleTransactions(userId, { ...window, today: input.today }),
  ])
  const buckets = categoryBuckets(categories, budget.lines)

  const result = computeFlex({
    today: input.today,
    cycle: window,
    flexCents: budget.flexCents,
    flexCategoryIds: categories
      .filter((category) => buckets.get(category.id) === 'FLEX')
      .map((category) => category.id),
    watchlists: watchlistsFromLines(categories, budget.lines),
    // Categoria apagada ou que não é de despesa conta como "Sem categoria" (RN-05).
    transactions: rows
      .flatMap(toFlexTxs)
      .map((tx) =>
        tx.categoryId !== null && !buckets.has(tx.categoryId) ? { ...tx, categoryId: null } : tx,
      ),
  })

  const shown = new Set<string | null>([
    ...result.byCategory.map((item) => item.categoryId),
    ...result.watch.map((item) => item.categoryId),
  ])

  return {
    ...result,
    limits: computeLimits({
      today: input.today,
      cycle: window,
      categories,
      lines: budget.lines,
      flex: result,
    }),
    today: input.today,
    cycle: budget.cycle,
    mode: budget.mode,
    isVirtual: budget.isVirtual,
    inheritedFrom: budget.inheritedFrom,
    cushionCents: budget.cushionCents,
    fixedPlannedCents: budget.totals.fixedCents,
    nonMonthlyProvisionCents: budget.totals.nonMonthlyProvisionCents,
    categories: categories
      .filter((category) => !category.isArchived || shown.has(category.id))
      .map((category) => ({ ...category, bucket: buckets.get(category.id)! })),
    assumptions: budget.assumptions,
  }
}
