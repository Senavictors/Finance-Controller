/**
 * API pública do módulo `goals` (FC2-F3-07). Não importa `@/server/db`: use `getGoalsDeps()` de
 * `./infra/default-deps` na borda (rotas, Server Components); testes passam repositórios em
 * memória. Documentação: `docs/domain/goals.md`.
 */
export { createGoal, type CreateGoalInput } from './application/create-goal'
export { updateGoal, type UpdateGoalInput } from './application/update-goal'
export { archiveGoal } from './application/archive-goal'
export { listGoals, type ListGoalsOptions, type ListGoalsResult } from './application/list-goals'
export {
  addContribution,
  type AddContributionInput,
  type AddContributionResult,
} from './application/add-contribution'
export { reorderPriorities } from './application/reorder-priorities'
export {
  convertWishToPurchase,
  type ConvertWishInput,
  type ConvertWishResult,
} from './application/convert-wish-to-purchase'
export type { GoalView } from './application/shared'
export type {
  CategoryOwnership,
  GoalPatch,
  GoalRepository,
  GoalsDeps,
  NewGoal,
} from './application/ports'
export { computeGoalProgress, type GoalProgress, type ProgressInput } from './domain/progress'
export { GOAL_ERROR_CODES, GoalError, isGoalError, type GoalErrorCode } from './domain/errors'
export { GOAL_KINDS, type GoalKind, type GoalRecord, type GoalStatus } from './domain/types'
