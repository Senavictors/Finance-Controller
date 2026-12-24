import type { CycleMode, ResolvedCycle } from '../domain/cycle'
import { monthlyProvision } from '../domain/non-monthly'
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
  const lines = (stored?.lines ?? []).map(toLineView)
  const total = (bucket: BudgetLineRecord['bucket']) =>
    lines
      .filter((line) => line.bucket === bucket)
      .reduce((sum, line) => sum + line.cyclePlannedCents, 0)

  return {
    id: stored?.cycle.id ?? null,
    isVirtual: !stored,
    today: input.today,
    cycle: current.cycle,
    mode: current.mode,
    flexCents: stored?.cycle.flexCents ?? 0,
    cushionCents: stored?.cycle.cushionCents ?? current.settings.cushionCents,
    expectedIncomeCents: stored?.cycle.expectedIncomeCents ?? null,
    lines,
    totals: {
      fixedCents: total('FIXED'),
      nonMonthlyProvisionCents: total('NON_MONTHLY'),
      flexPlannedCents: total('FLEX'),
    },
    assumptions: stored
      ? current.assumptions
      : [...current.assumptions, ASSUMPTIONS.CYCLE_NOT_CONFIGURED],
  }
}
