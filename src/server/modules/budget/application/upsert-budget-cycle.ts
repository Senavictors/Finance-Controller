import { BudgetError } from '../domain/errors'
import { MAX_BUDGET_CENTS } from '../domain/types'
import { ensureCycle } from './cycle-inheritance'
import { getBudgetCycle, type BudgetCycleView } from './get-budget-cycle'
import type { BudgetDeps } from './ports'
import { resolveCurrentCycle } from './shared'

export interface UpsertBudgetCycleInput {
  today: string
  flexCents?: number
  cushionCents?: number
  expectedIncomeCents?: number | null
}

export function assertBudgetCents(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_BUDGET_CENTS) {
    throw new BudgetError(
      'BUDGET_INVALID_INPUT',
      'O valor deve ser inteiro, em centavos, entre zero e o teto permitido.',
      { field },
    )
  }
}

/** Cria ou atualiza o orçamento do ciclo que contém `today`; campo omitido não muda. */
export async function upsertBudgetCycle(
  userId: string,
  input: UpsertBudgetCycleInput,
  deps: BudgetDeps,
): Promise<BudgetCycleView> {
  const { today, ...values } = input
  for (const [field, value] of Object.entries(values)) {
    if (value !== undefined && value !== null) assertBudgetCents(value, field)
  }
  const { cycle, settings } = await resolveCurrentCycle(userId, today, deps)
  // Ciclo novo nasce copiado do anterior; o que veio na entrada prevalece.
  await ensureCycle(userId, cycle, settings, deps)
  await deps.repo.upsertCycle(
    userId,
    { startDate: cycle.start, endDate: cycle.end, ...values },
    { flexCents: 0, cushionCents: settings.cushionCents },
  )
  return getBudgetCycle(userId, { today }, deps)
}
