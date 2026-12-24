import { GoalError } from '../domain/errors'
import {
  assertGoalDate,
  assertPositiveCents,
  debtProgressValues,
  normalizeGoalName,
  statusForSaved,
} from '../domain/rules'
import type { GoalPatch, GoalsDeps } from './ports'
import {
  assertCategory,
  assertReserveAccount,
  requireGoal,
  requireLinkableDebt,
  toGoalView,
  type GoalView,
} from './shared'

/** O tipo é imutável; `null` limpa o campo. */
export interface UpdateGoalInput {
  name?: string
  targetCents?: number
  targetDate?: Date | null
  accountId?: string | null
  loanId?: string
  categoryId?: string | null
  notes?: string | null
}

export async function updateGoal(
  userId: string,
  goalId: string,
  input: UpdateGoalInput,
  deps: GoalsDeps,
): Promise<GoalView> {
  const existing = await requireGoal(deps, userId, goalId)
  if (Object.values(input).every((value) => value === undefined)) {
    throw new GoalError('GOAL_INVALID_INPUT', 'Informe ao menos um campo para alterar.')
  }

  const patch: GoalPatch = {}
  if (input.name !== undefined) patch.name = normalizeGoalName(input.name)
  if (input.targetDate !== undefined) {
    patch.targetDate = input.targetDate && assertGoalDate(input.targetDate, 'targetDate')
  }
  if (input.notes !== undefined) patch.notes = input.notes?.trim() || null
  if (input.targetCents !== undefined) {
    if (existing.kind === 'DEBT_PAYOFF') {
      throw new GoalError('GOAL_DERIVED_VALUE', 'O alvo de uma quitação vem da dívida.')
    }
    patch.targetCents = assertPositiveCents(input.targetCents, 'targetCents')
  }
  if (input.loanId !== undefined) {
    if (existing.kind !== 'DEBT_PAYOFF') {
      throw new GoalError('GOAL_INVALID_INPUT', 'Só metas de quitação se ligam a uma dívida.', {
        field: 'loanId',
      })
    }
    const debt = debtProgressValues(await requireLinkableDebt(deps, userId, input.loanId))
    patch.loanId = input.loanId
    patch.targetCents = debt.targetCents
    patch.currentCents = debt.savedCents
  }
  if (input.accountId !== undefined) {
    if (input.accountId) await assertReserveAccount(deps, userId, input.accountId)
    patch.accountId = input.accountId
  }
  if (input.categoryId !== undefined) {
    if (input.categoryId) await assertCategory(deps, userId, input.categoryId)
    patch.categoryId = input.categoryId
  }

  const updated = await deps.ledger.runInTransaction({ userId }, async (uow) => {
    await deps.goals.lock(userId, goalId, uow.tx)
    const goal = await requireGoal(deps, userId, goalId, uow.tx)
    if (goal.status === 'ARCHIVED') {
      throw new GoalError('GOAL_NOT_ACTIVE', 'Meta arquivada não pode ser alterada.')
    }
    const status = statusForSaved(
      goal.kind,
      goal.status,
      goal.currentCents,
      patch.targetCents ?? goal.targetCents,
    )
    return deps.goals.update(userId, goalId, { ...patch, status }, uow.tx)
  })
  return toGoalView(deps, updated!)
}
