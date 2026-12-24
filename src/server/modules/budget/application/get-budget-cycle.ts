import type { CycleMode, ResolvedCycle } from '../domain/cycle'
import { monthlyProvision } from '../domain/non-monthly'
import { INHERITED_LINE_PREFIX } from './cycle-inheritance'
import type { BudgetDeps, BudgetLineRecord } from './ports'
import { ASSUMPTIONS, resolveCurrentCycle, type BudgetAssumption } from './shared'

export type BudgetLineView = BudgetLineRecord & {
  /** Quanto a linha pesa no ciclo (NON_MONTHLY: `ceil(anual / 12)`). */
  cyclePlannedCents: number
}

export interface BudgetCycleView {
  /** `null` enquanto o ciclo é virtual (ainda não gravado). */
  id: string | null
  isVirtual: boolean
  /** Início do ciclo de onde vêm flex, colchão e linhas enquanto este é virtual. */
  inheritedFrom: string | null
  today: string
  cycle: ResolvedCycle
  mode: CycleMode
  flexCents: number
  cushionCents: number
  expectedIncomeCents: number | null
  lines: BudgetLineView[]
  totals: { fixedCents: number; nonMonthlyProvisionCents: number; flexPlannedCents: number }
  assumptions: BudgetAssumption[]
}

export function toLineView(line: BudgetLineRecord): BudgetLineView {
  return {
    ...line,
    cyclePlannedCents:
      line.bucket === 'NON_MONTHLY' ? monthlyProvision(line.plannedCents) : line.plannedCents,
  }
}

export async function getBudgetCycle(
  userId: string,
  input: { today: string },
  deps: BudgetDeps,
): Promise<BudgetCycleView> {
  const current = await resolveCurrentCycle(userId, input.today, deps)
  const stored = await deps.repo.findCycle(userId, current.cycle.start)
  // Ciclo virtual herda o anterior mais recente; os ids herdados não apontam para o histórico.
  const previous = stored
    ? null
    : await deps.repo.findLatestCycleBefore(userId, current.cycle.start)
  const source =
    stored?.lines ??
    (previous?.lines ?? []).map((line) => ({ ...line, id: `${INHERITED_LINE_PREFIX}${line.id}` }))
  const lines = source.map(toLineView)
  const total = (bucket: BudgetLineRecord['bucket']) =>
    lines
      .filter((line) => line.bucket === bucket)
      .reduce((sum, line) => sum + line.cyclePlannedCents, 0)

  return {
    id: stored?.cycle.id ?? null,
    isVirtual: !stored,
    inheritedFrom: previous?.cycle.startDate ?? null,
    today: input.today,
    cycle: current.cycle,
    mode: current.mode,
    flexCents: stored?.cycle.flexCents ?? previous?.cycle.flexCents ?? 0,
    cushionCents:
      stored?.cycle.cushionCents ?? previous?.cycle.cushionCents ?? current.settings.cushionCents,
    expectedIncomeCents: stored?.cycle.expectedIncomeCents ?? null,
    lines,
    totals: {
      fixedCents: total('FIXED'),
      nonMonthlyProvisionCents: total('NON_MONTHLY'),
      flexPlannedCents: total('FLEX'),
    },
    assumptions: stored
      ? current.assumptions
      : [
          ...current.assumptions,
          previous ? ASSUMPTIONS.CYCLE_INHERITED : ASSUMPTIONS.CYCLE_NOT_CONFIGURED,
        ],
  }
}
