import type { LedgerWarning } from '@/server/modules/ledger'
import { businessDay } from '../domain/calendar'
import { GoalError } from '../domain/errors'
import { applyContribution, assertGoalDate } from '../domain/rules'
import type { GoalsDeps } from './ports'
import { requireAccount, requireGoal, toGoalView, type GoalView } from './shared'

export interface AddContributionInput {
  /** Positivo = aporte; negativo = retirada. */
  amountCents: number
  /** Meio-dia UTC; não pode ser futura. Padrão: hoje. */
  date?: Date
  /** Cria uma transferência real entre `fromAccountId` e a conta da meta. */
  linkTransfer?: boolean
  /** A outra conta: origem no aporte, destino na retirada. */
  fromAccountId?: string
}

export interface AddContributionResult {
  goal: GoalView
  transfer: { transferId: string; outgoingId: string; incomingId: string } | null
  warnings: LedgerWarning[]
}

/**
 * Ajusta o poupado com a meta travada. Não há histórico de aportes: só o total é gravado.
 */
export async function addContribution(
  userId: string,
  goalId: string,
  input: AddContributionInput,
  deps: GoalsDeps,
): Promise<AddContributionResult> {
  const today = businessDay(deps.clock())
  const date = assertGoalDate(input.date ?? today, 'date')
  if (date.getTime() > today.getTime()) {
    throw new GoalError('GOAL_INVALID_INPUT', 'A data do aporte não pode ser futura.', {
      field: 'date',
    })
  }
  if (input.linkTransfer !== true && input.fromAccountId) {
    throw new GoalError('GOAL_INVALID_INPUT', 'Conta de origem só vale com transferência.', {
      field: 'fromAccountId',
    })
  }

  const result = await deps.ledger.runInTransaction({ userId }, async (uow) => {
    await deps.goals.lock(userId, goalId, uow.tx)
    const goal = await requireGoal(deps, userId, goalId, uow.tx)
    const next = applyContribution(goal, input.amountCents)
    // Montada antes de qualquer escrita: se falhar, nada foi gravado e repetir é seguro. Depois do
    // commit, uma falha liberaria a chave de idempotência e duplicaria o aporte.
    const view = await toGoalView(deps, { ...goal, ...next })

    let transfer: AddContributionResult['transfer'] = null
    let warnings: LedgerWarning[] = []
    if (input.linkTransfer) {
      const other = input.fromAccountId
      if (!goal.accountId || !other) {
        throw new GoalError(
          'GOAL_INVALID_INPUT',
          'A transferência exige a conta da meta e a conta de origem.',
          { field: goal.accountId ? 'fromAccountId' : 'accountId' },
        )
      }
      const account = await requireAccount(() => uow.getAccountPosition(other))
      if (account.accountType === 'CREDIT_CARD') {
        throw new GoalError('GOAL_INVALID_INPUT', 'Use uma conta que não seja cartão.', {
          field: 'fromAccountId',
        })
      }
      const deposit = input.amountCents > 0
      const created = await uow.createTransfer({
        sourceAccountId: deposit ? other : goal.accountId,
        destinationAccountId: deposit ? goal.accountId : other,
        amount: Math.abs(input.amountCents),
        date,
        description: `${deposit ? 'Aporte' : 'Retirada'}: ${goal.name}`,
        tags: [`meta:${goal.id}`],
      })
      transfer = {
        transferId: created.transferId,
        outgoingId: created.outgoing.id,
        incomingId: created.incoming.id,
      }
      warnings = created.warnings
    }

    await deps.goals.update(userId, goalId, next, uow.tx)
    return { goal: view, transfer, warnings }
  })

  return result
}
