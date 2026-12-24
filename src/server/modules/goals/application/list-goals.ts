import { compareGoals } from '../domain/rules'
import type { GoalKind } from '../domain/types'
import type { GoalsDeps } from './ports'
import { toGoalView, type GoalView } from './shared'

export interface ListGoalsOptions {
  kind?: GoalKind
  /** Padrão `false`. */
  includeArchived?: boolean
  /** Padrão: relógio das dependências. */
  now?: Date
}

export interface ListGoalsResult {
  /** Por tipo (reserva, prioridade, quitação, desejo), prioridade e criação. */
  goals: GoalView[]
}

export async function listGoals(
  userId: string,
  options: ListGoalsOptions,
  deps: GoalsDeps,
): Promise<ListGoalsResult> {
  const now = options.now ?? deps.clock()
  const records = (await deps.goals.list(userId))
    .filter((goal) => options.includeArchived || goal.status !== 'ARCHIVED')
    .filter((goal) => !options.kind || goal.kind === options.kind)
    .sort(compareGoals)
  return { goals: await Promise.all(records.map((goal) => toGoalView(deps, goal, now))) }
}
