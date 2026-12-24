import { planPriorityOrder } from '../domain/rules'
import type { GoalsDeps } from './ports'
import { toGoalView, type GoalView } from './shared'

/** Reescreve a ordem 1..n das metas de prioridade numa única transação. */
export async function reorderPriorities(
  userId: string,
  orderedIds: readonly string[],
  deps: GoalsDeps,
): Promise<{ goals: GoalView[] }> {
  const records = await deps.ledger.runInTransaction({ userId }, async (uow) => {
    await deps.goals.lockPriorities(userId, uow.tx)
    const priorities = (await deps.goals.list(userId, uow.tx)).filter((g) => g.kind === 'PRIORITY')
    const updated = []
    for (const { id, priority } of planPriorityOrder(priorities, orderedIds)) {
      updated.push((await deps.goals.update(userId, id, { priority }, uow.tx))!)
    }
    return updated.slice(0, orderedIds.length)
  })
  return { goals: await Promise.all(records.map((goal) => toGoalView(deps, goal))) }
}
