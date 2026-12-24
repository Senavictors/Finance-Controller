import { LedgerError, type LedgerTxn } from '../domain/types'
import type { LedgerContext, LedgerDeps, ReviewStatePatch } from './ports'
import { notifyMutation } from './shared'

/**
 * Grava o estado de revisão e/ou o adiamento (Inbox). São rótulos: não mudam saldo e valem
 * também para `RECONCILED`. Marcar `REVIEWED` cancela o adiamento. Em perna de transferência
 * altera só a perna informada.
 */
export async function setReviewState(
  deps: LedgerDeps,
  ctx: LedgerContext,
  id: string,
  input: ReviewStatePatch,
): Promise<LedgerTxn> {
  if (input.review === undefined && input.snoozedUntil === undefined) {
    throw new LedgerError('LEDGER_EMPTY_PATCH', 'Nenhum estado de revisão informado.')
  }
  const patch: ReviewStatePatch =
    input.review === 'REVIEWED' ? { review: 'REVIEWED', snoozedUntil: null } : input

  const transaction = await deps.repo.withTransaction(async (tx) => {
    const [locked] = await tx.lockTxns(ctx.userId, [id])
    if (!locked) throw new LedgerError('LEDGER_TXN_NOT_FOUND', 'Lançamento não encontrado.', { id })
    return tx.updateReviewState(ctx.userId, id, patch)
  })

  await notifyMutation(deps, {
    userId: ctx.userId,
    type: 'UPDATE',
    accountIds: [transaction.accountId],
    transactionIds: [transaction.id],
  })
  return transaction
}
