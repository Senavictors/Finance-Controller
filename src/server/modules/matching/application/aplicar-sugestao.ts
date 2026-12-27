/**
 * Converte lançamentos já gravados em transferência ou pagamento de fatura, pelos use-cases do
 * ledger e dos cartões, numa única transação. Os originais são substituídos pelo par, que herda
 * `importHash` (reimportar não duplica), lote, chave de pedido e descrições.
 */
import {
  hasRefundAllocations,
  isRequestKey,
  type LedgerTxn,
  type LedgerUnitOfWork,
} from '@/server/modules/ledger'
import { payStatement } from '@/server/modules/cards'
import { MatchingError } from '../domain/errors'
import { TRANSFER_DAY_WINDOW } from '../domain/detect'
import { isConvertible } from './listar-sugestoes'
import type { MatchingDeps } from './ports'

const TAG = 'conciliado'

const linksOf = (txn: LedgerTxn) => ({
  ...(txn.importHash ? { importHash: txn.importHash } : {}),
  ...(txn.importBatchId ? { importBatchId: txn.importBatchId } : {}),
  ...(isRequestKey(txn.occurrenceKey) ? { occurrenceKey: txn.occurrenceKey } : {}),
})

async function requireConvertible(
  deps: MatchingDeps,
  uow: LedgerUnitOfWork,
  id: string,
): Promise<LedgerTxn> {
  const txn = await uow.findTransaction(id)
  if (!txn) throw new MatchingError('Lançamento não encontrado.')
  const refunds = await uow.listTransactions({ refundOfId: id, limit: 1 })
  if (
    !isConvertible(txn) ||
    (txn.occurrenceKey !== null && !isRequestKey(txn.occurrenceKey)) ||
    refunds.items.length > 0 ||
    (await hasRefundAllocations(uow, id)) ||
    (await deps.hasDependents([id], uow.tx))
  ) {
    throw new MatchingError(
      `"${txn.description}" não pode ser convertido (já é par, previsto, editado à mão ou tem vínculos).`,
    )
  }
  return txn
}

export async function applyTransferSuggestion(
  deps: MatchingDeps,
  userId: string,
  input: { outgoingId: string; incomingId: string },
) {
  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    await uow.lockOccurrenceKeys([`match:${input.outgoingId}`, `match:${input.incomingId}`])
    const out = await requireConvertible(deps, uow, input.outgoingId)
    const into = await requireConvertible(deps, uow, input.incomingId)
    const days = Math.abs(into.date.getTime() - out.date.getTime()) / 86_400_000
    if (
      out.amount >= 0 ||
      into.amount !== -out.amount ||
      out.accountId === into.accountId ||
      days > TRANSFER_DAY_WINDOW
    ) {
      throw new MatchingError('Os dois lançamentos não formam uma transferência entre contas.')
    }
    const accounts = await deps.cards.repo.listAccounts(userId)
    const onCard = accounts.some(
      (a) => a.type === 'CREDIT_CARD' && (a.id === out.accountId || a.id === into.accountId),
    )
    if (onCard) {
      throw new MatchingError(
        'Cartão de crédito não entra em transferência: use a sugestão de pagamento de fatura.',
      )
    }
    const clean = deps.scrub ?? ((text: string) => text)
    await uow.deleteTransaction(out.id)
    await uow.deleteTransaction(into.id)
    const pair = await uow.createTransfer({
      sourceAccountId: out.accountId,
      destinationAccountId: into.accountId,
      amount: -out.amount,
      date: out.date,
      description: clean(out.description),
      notes: clean(
        [out.notes, into.notes, `Entrada no extrato: ${into.description}`]
          .filter(Boolean)
          .join('\n'),
      ),
      status: out.status === 'PENDING' || into.status === 'PENDING' ? 'PENDING' : 'CLEARED',
      source: out.source,
      tags: [...new Set([...out.tags, ...into.tags, TAG])],
      outgoing: linksOf(out),
      incoming: linksOf(into),
    })
    return {
      outgoingId: pair.outgoing.id,
      incomingId: pair.incoming.id,
      replacedIds: [out.id, into.id],
    }
  })
}

export async function applyCardPaymentSuggestion(
  deps: MatchingDeps,
  userId: string,
  input: { transactionId: string; statementId: string },
) {
  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    // Ordem de locks do pagamento: fatura antes das linhas do ledger.
    await uow.lockOccurrenceKeys([`match:${input.transactionId}`])
    await deps.cards.repo.lockStatements(userId, [input.statementId], uow.tx)
    const original = await requireConvertible(deps, uow, input.transactionId)
    if (original.amount >= 0) throw new MatchingError('Pagamento de fatura é uma saída da conta.')
    await uow.deleteTransaction(original.id)
    // O mesmo use-case de pagamento, dentro desta transação (falha desfaz a exclusão).
    const ledger = {
      ...deps.cards.ledger,
      runInTransaction: <T>(_ctx: unknown, fn: (inner: LedgerUnitOfWork) => Promise<T>) => fn(uow),
    }
    const paid = await payStatement(
      { ...deps.cards, ledger },
      { userId },
      {
        statementId: input.statementId,
        sourceAccountId: original.accountId,
        amount: -original.amount,
        date: original.date,
        description: original.description,
      },
    )
    const links = linksOf(original)
    if (Object.keys(links).length > 0) {
      await uow.setTransactionLinks(paid.sourceTransactionId, links, { actor: 'SYSTEM' })
    }
    return {
      sourceTransactionId: paid.sourceTransactionId,
      replacedIds: [original.id],
      statement: paid.statement,
    }
  })
}
