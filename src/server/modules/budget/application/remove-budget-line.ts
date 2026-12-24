import { BudgetError } from '../domain/errors'
import { inheritedSource, isInheritedLineId, materializeTwin } from './cycle-inheritance'
import type { BudgetDeps } from './ports'
import { resolveCurrentCycle } from './shared'

/** `today` só é necessário para remover uma linha herdada (grava o ciclo corrente sem ela). */
export async function removeBudgetLine(
  userId: string,
  lineId: string,
  deps: BudgetDeps,
  today?: string,
): Promise<void> {
  let target: string | undefined = lineId
  if (isInheritedLineId(lineId) && today !== undefined) {
    const { cycle, settings } = await resolveCurrentCycle(userId, today, deps)
    const source = await inheritedSource(userId, cycle.start, lineId, deps)
    target = source && (await materializeTwin(userId, cycle, settings, source, deps))?.id
  }
  if (!target || !(await deps.repo.deleteLine(userId, target))) {
    throw new BudgetError('BUDGET_LINE_NOT_FOUND', 'Linha de orçamento não encontrada.')
  }
}
