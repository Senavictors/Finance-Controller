import type { GoalsDeps } from './ports'
import { requireGoal, toGoalView, type GoalView } from './shared'

/** Arquiva (some da listagem padrão, sem apagar). Repetir não tem efeito. */
export async function archiveGoal(
  userId: string,
  goalId: string,
  deps: GoalsDeps,
): Promise<GoalView> {
  await requireGoal(deps, userId, goalId)
  const updated = await deps.goals.update(userId, goalId, { status: 'ARCHIVED' })
  return toGoalView(deps, updated!)
}
