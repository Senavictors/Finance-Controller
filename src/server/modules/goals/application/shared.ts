import { getDebtDetail, isDebtError } from '@/server/modules/debts'
import { LedgerError, type AccountPosition, type TransactionHandle } from '@/server/modules/ledger'
import { businessDay, toDateKey } from '../domain/calendar'
import { GoalError } from '../domain/errors'
import { computeGoalProgress, type GoalProgress } from '../domain/progress'
import { debtProgressValues, type DebtSnapshot } from '../domain/rules'
import type { GoalKind, GoalRecord, GoalStatus } from '../domain/types'
import type { GoalsDeps } from './ports'

/** Meta como UI, bot e MCP a consomem (serializável). */
export interface GoalView {
  id: string
  kind: GoalKind
  name: string
  /** Em `DEBT_PAYOFF` ativa, vira `DONE` quando a dívida está quitada (derivado na leitura). */
  status: GoalStatus
  targetCents: number
  savedCents: number
  targetDate: string | null
  priority: number
  accountId: string | null
  loanId: string | null
  categoryId: string | null
  notes: string | null
  /** Poupado já cobre o alvo (num `WISH` ativo: pronto para comprar). */
  reached: boolean
  /** `WISH` convertido em compra. */
  purchased: boolean
  /** `DEBT_PAYOFF` cuja dívida foi apagada: os valores são o último retrato gravado. */
  loanMissing: boolean
  progress: GoalProgress
}

export async function requireGoal(
  deps: GoalsDeps,
  userId: string,
  goalId: string,
  tx?: TransactionHandle,
): Promise<GoalRecord> {
  const goal = await deps.goals.find(userId, goalId, tx)
  if (!goal) throw new GoalError('GOAL_NOT_FOUND', 'Meta não encontrada.')
  return goal
}

/** Conta do usuário pela posição do ledger; `position` permite ler dentro de uma unit of work. */
export async function requireAccount(
  position: () => Promise<AccountPosition>,
): Promise<AccountPosition> {
  try {
    return await position()
  } catch (error) {
    if (error instanceof LedgerError && error.code === 'LEDGER_ACCOUNT_NOT_FOUND') {
      throw new GoalError('GOAL_ACCOUNT_NOT_FOUND', 'Conta não encontrada.')
    }
    throw error
  }
}

/** A reserva de uma meta precisa ser uma conta do usuário que não seja cartão de crédito. */
export async function assertReserveAccount(
  deps: GoalsDeps,
  userId: string,
  accountId: string,
): Promise<void> {
  const account = await requireAccount(() => deps.ledger.getAccountPosition({ userId }, accountId))
  if (account.accountType === 'CREDIT_CARD') {
    throw new GoalError('GOAL_INVALID_INPUT', 'Cartão de crédito não pode guardar uma reserva.', {
      field: 'accountId',
    })
  }
}

export async function assertCategory(
  deps: GoalsDeps,
  userId: string,
  categoryId: string,
): Promise<void> {
  if (!(await deps.categories.exists(userId, categoryId))) {
    throw new GoalError('GOAL_CATEGORY_NOT_FOUND', 'Categoria não encontrada.')
  }
}

/** Dívida ligada, ou `null` se não existe (ou é de outro usuário). */
export async function readDebt(
  deps: GoalsDeps,
  userId: string,
  loanId: string,
  now: Date,
): Promise<DebtSnapshot | null> {
  try {
    const { loan, summary } = await getDebtDetail(userId, loanId, { now }, deps.debts)
    return {
      principalCents: loan.principalCents,
      outstandingCents: summary.outstanding,
      paidOff: loan.status === 'PAID_OFF',
      payoffDate: summary.payoffDate,
    }
  } catch (error) {
    if (isDebtError(error) && error.code === 'DEBT_LOAN_NOT_FOUND') return null
    throw error
  }
}

/** Dívida para ligar a uma meta: do usuário e com principal (contrato parcelado). */
export async function requireLinkableDebt(
  deps: GoalsDeps,
  userId: string,
  loanId: string,
): Promise<DebtSnapshot> {
  const debt = await readDebt(deps, userId, loanId, deps.clock())
  if (!debt) throw new GoalError('GOAL_LOAN_NOT_FOUND', 'Dívida não encontrada.')
  if (debt.principalCents <= 0) {
    throw new GoalError(
      'GOAL_INVALID_INPUT',
      'Esta dívida não tem valor contratado (cheque especial ou rotativo): não vira meta.',
      { field: 'loanId' },
    )
  }
  return debt
}

export async function toGoalView(
  deps: GoalsDeps,
  goal: GoalRecord,
  now: Date = deps.clock(),
): Promise<GoalView> {
  let { targetCents, currentCents: savedCents, status } = goal
  let externalEtaDate: Date | null | undefined
  let loanMissing = false

  if (goal.kind === 'DEBT_PAYOFF') {
    const debt = goal.loanId ? await readDebt(deps, goal.userId, goal.loanId, now) : null
    externalEtaDate = debt?.payoffDate ?? null
    if (debt) {
      ;({ targetCents, savedCents } = debtProgressValues(debt))
      if (status !== 'ARCHIVED') status = savedCents >= targetCents ? 'DONE' : 'ACTIVE'
    } else {
      loanMissing = true
    }
  }

  return {
    id: goal.id,
    kind: goal.kind,
    name: goal.name,
    status,
    targetCents,
    savedCents,
    targetDate: goal.targetDate ? toDateKey(goal.targetDate) : null,
    priority: goal.priority,
    accountId: goal.accountId,
    loanId: goal.loanId,
    categoryId: goal.categoryId,
    notes: goal.notes,
    reached: savedCents >= targetCents,
    purchased: goal.kind === 'WISH' && goal.status === 'DONE',
    loanMissing,
    progress: computeGoalProgress({
      goalId: goal.id,
      targetCents,
      savedCents,
      targetDate: goal.targetDate,
      // Não há histórico de aportes persistido: o ritmo é desconhecido.
      monthlyPaceCents: null,
      today: businessDay(now),
      externalEtaDate,
    }),
  }
}
