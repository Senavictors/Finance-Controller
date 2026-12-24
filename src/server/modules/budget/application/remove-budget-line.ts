import { BudgetError } from '../domain/errors'
import type { BudgetDeps } from './ports'

export async function removeBudgetLine(
  userId: string,
  lineId: string,
  deps: BudgetDeps,
): Promise<void> {
  if (!(await deps.repo.deleteLine(userId, lineId))) {
    throw new BudgetError('BUDGET_LINE_NOT_FOUND', 'Linha de orçamento não encontrada.')
  }
}
