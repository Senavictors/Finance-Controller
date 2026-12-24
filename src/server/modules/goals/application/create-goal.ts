import { GoalError } from '../domain/errors'
import {
  assertGoalDate,
  assertPositiveCents,
  debtProgressValues,
  normalizeGoalName,
} from '../domain/rules'
import type { GoalKind } from '../domain/types'
import type { GoalsDeps } from './ports'
import {
  assertCategory,
  assertReserveAccount,
  requireLinkableDebt,
  toGoalView,
  type GoalView,
} from './shared'

export interface CreateGoalInput {
  kind: GoalKind
  name: string
  /** Obrigatório, exceto em `DEBT_PAYOFF` (derivado do contrato). */
  targetCents?: number
  targetDate?: Date | null
  accountId?: string | null
  /** Obrigatório (e só aceito) em `DEBT_PAYOFF`. */
  loanId?: string | null
  categoryId?: string | null
  notes?: string | null
}

export async function createGoal(
  userId: string,
  input: CreateGoalInput,
  deps: GoalsDeps,
): Promise<GoalView> {
  const name = normalizeGoalName(input.name)
  if (input.targetDate) assertGoalDate(input.targetDate, 'targetDate')

  let targetCents: number
  let currentCents = 0
  if (input.kind === 'DEBT_PAYOFF') {
    if (!input.loanId) {
      throw new GoalError('GOAL_INVALID_INPUT', 'Meta de quitação exige uma dívida.', {
        field: 'loanId',
      })
    }
    if (input.targetCents !== undefined) {
      throw new GoalError('GOAL_DERIVED_VALUE', 'O alvo de uma quitação vem da dívida.')
    }
    const debt = debtProgressValues(await requireLinkableDebt(deps, userId, input.loanId))
    targetCents = debt.targetCents
    currentCents = debt.savedCents
  } else {
    if (input.loanId) {
      throw new GoalError('GOAL_INVALID_INPUT', 'Só metas de quitação se ligam a uma dívida.', {
        field: 'loanId',
      })
    }
    targetCents = assertPositiveCents(input.targetCents, 'targetCents')
  }
  if (input.accountId) await assertReserveAccount(deps, userId, input.accountId)
  if (input.categoryId) await assertCategory(deps, userId, input.categoryId)

  const id = deps.newId()
  const record = await deps.ledger.runInTransaction({ userId }, async (uow) => {
    let priority = 0
    if (input.kind === 'PRIORITY') {
      await deps.goals.lockPriorities(userId, uow.tx)
      const goals = await deps.goals.list(userId, uow.tx)
      priority =
        1 + Math.max(0, ...goals.filter((g) => g.kind === 'PRIORITY').map((g) => g.priority))
    }
    return deps.goals.insert(
      {
        id,
        userId,
        kind: input.kind,
        name,
        targetCents,
        currentCents,
        targetDate: input.targetDate ?? null,
        priority,
        accountId: input.accountId ?? null,
        loanId: input.loanId ?? null,
        categoryId: input.categoryId ?? null,
        status: 'ACTIVE',
        notes: input.notes?.trim() || null,
      },
      uow.tx,
    )
  })
  return toGoalView(deps, record)
}
