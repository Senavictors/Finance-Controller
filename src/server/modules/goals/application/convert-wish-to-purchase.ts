import { createCardsService } from '@/server/modules/cards'
import type { LedgerService, LedgerTxn, LedgerUnitOfWork } from '@/server/modules/ledger'
import { businessDay } from '../domain/calendar'
import { GoalError } from '../domain/errors'
import { assertGoalDate, assertPositiveCents } from '../domain/rules'
import type { GoalRecord } from '../domain/types'
import type { GoalsDeps } from './ports'
import { assertCategory, requireAccount, requireGoal, toGoalView, type GoalView } from './shared'

export interface ConvertWishInput {
  /** Conta (despesa) ou cartão (compra, com parcelas). */
  accountId: string
  /** Padrão: o alvo da meta. */
  amountCents?: number
  /** Meio-dia UTC; não pode ser futura. Padrão: hoje. */
  date?: Date
  /** Só cartão. Padrão 1. */
  installmentCount?: number
  /** Padrão: a categoria da meta. */
  categoryId?: string | null
}

export interface ConvertWishResult {
  goal: GoalView
  /** `true` numa repetição: nada novo foi lançado. */
  alreadyPurchased: boolean
  /** Lançamentos criados; na repetição, o primeiro deles (se ainda existir). */
  transactionIds: string[]
}

const purchaseKey = (goalId: string) => `goal-purchase:${goalId}`

/**
 * Converte um desejo ativo em compra. Idempotente pelo estado da meta, lido com a linha
 * travada na mesma transação do lançamento; a `occurrenceKey` única reforça.
 */
export async function convertWishToPurchase(
  userId: string,
  goalId: string,
  input: ConvertWishInput,
  deps: GoalsDeps,
): Promise<ConvertWishResult> {
  const today = businessDay(deps.clock())
  const date = assertGoalDate(input.date ?? today, 'date')
  if (date.getTime() > today.getTime()) {
    throw new GoalError('GOAL_INVALID_INPUT', 'A data da compra não pode ser futura.', {
      field: 'date',
    })
  }
  if (input.categoryId) await assertCategory(deps, userId, input.categoryId)

  const result = await deps.ledger.runInTransaction({ userId }, async (uow) => {
    await deps.goals.lock(userId, goalId, uow.tx)
    const goal = await requireGoal(deps, userId, goalId, uow.tx)
    if (goal.kind !== 'WISH') {
      throw new GoalError('GOAL_NOT_WISH', 'Só um desejo pode virar compra.')
    }
    if (goal.status === 'DONE') {
      const existing = await uow.findTransactionByOccurrenceKey(purchaseKey(goalId))
      return { record: goal, alreadyPurchased: true, ids: existing ? [existing.id] : [] }
    }
    if (goal.status !== 'ACTIVE') {
      throw new GoalError('GOAL_NOT_ACTIVE', 'A meta está arquivada.')
    }

    const amount = assertPositiveCents(input.amountCents ?? goal.targetCents, 'amountCents')
    const transactions = await launch(deps, userId, uow, goal, { ...input, date }, amount)
    const record = await deps.goals.update(userId, goalId, { status: 'DONE' }, uow.tx)
    return { record: record!, alreadyPurchased: false, ids: transactions.map((t) => t.id) }
  })

  return {
    goal: await toGoalView(deps, result.record),
    alreadyPurchased: result.alreadyPurchased,
    transactionIds: result.ids,
  }
}

async function launch(
  deps: GoalsDeps,
  userId: string,
  uow: LedgerUnitOfWork,
  goal: GoalRecord,
  input: ConvertWishInput & { date: Date },
  amount: number,
): Promise<LedgerTxn[]> {
  const account = await requireAccount(() => uow.getAccountPosition(input.accountId))
  const categoryId = input.categoryId === undefined ? goal.categoryId : input.categoryId
  const tags = [`meta:${goal.id}`]

  if (account.accountType !== 'CREDIT_CARD') {
    if ((input.installmentCount ?? 1) > 1) {
      throw new GoalError('GOAL_INVALID_INPUT', 'Parcelas só no cartão de crédito.', {
        field: 'installmentCount',
      })
    }
    const created = await uow.createTransaction({
      accountId: input.accountId,
      kind: 'EXPENSE',
      amount,
      date: input.date,
      description: goal.name,
      categoryId,
      tags,
      occurrenceKey: purchaseKey(goal.id),
    })
    return [created.transaction]
  }

  // O serviço de cartões abre a própria unit of work; aqui ele entra na que já está aberta.
  const ledger: LedgerService = { ...deps.ledger, runInTransaction: (_ctx, fn) => fn(uow) }
  const purchase = await createCardsService({ ...deps.cards, ledger }).createCardPurchase(
    { userId },
    {
      accountId: input.accountId,
      amount,
      installmentCount: input.installmentCount,
      date: input.date,
      description: goal.name,
      categoryId,
    },
  )
  for (const txn of purchase.transactions) {
    await uow.updateTransaction(txn.id, { tags }, { actor: 'SYSTEM' })
  }
  await uow.setTransactionLinks(purchase.transactions[0]!.id, {
    occurrenceKey: purchaseKey(goal.id),
  })
  return purchase.transactions
}
