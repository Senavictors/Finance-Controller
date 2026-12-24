import { isCardConfigured } from '@/server/modules/cards'
import type { LedgerTxn } from '@/server/modules/ledger'
import {
  suggestCardPayments,
  suggestTransfers,
  type CashMovement,
  type OpenStatement,
} from '../domain/detect'
import type { MatchingDeps } from './ports'

/** Lançamento que ainda pode virar perna de um par. */
export function isConvertible(txn: LedgerTxn): boolean {
  return (
    (txn.kind === 'EXPENSE' || txn.kind === 'INCOME') &&
    (txn.status === 'CLEARED' || txn.status === 'PENDING') &&
    txn.transferId === null &&
    txn.seriesId === null &&
    txn.refundOfId === null &&
    txn.statementId === null &&
    !Object.values(txn.userLocked).some(Boolean)
  )
}

/** Leitura: pares de transferência e pagamentos de fatura prováveis no período. */
export async function listSuggestions(
  deps: MatchingDeps,
  userId: string,
  period: { from: Date; to: Date },
) {
  const accounts = await deps.cards.repo.listAccounts(userId)
  const names = new Map(accounts.filter((a) => a.type !== 'CREDIT_CARD').map((a) => [a.id, a.name]))
  const movements: CashMovement[] = []
  let cursor: string | undefined
  do {
    const page = await deps.ledger.listTransactions(
      { userId },
      { ...period, limit: 100, ...(cursor ? { cursor } : {}) },
    )
    for (const txn of page.items) {
      const accountName = names.get(txn.accountId)
      if (accountName === undefined || !isConvertible(txn)) continue
      movements.push({
        id: txn.id,
        accountId: txn.accountId,
        accountName,
        date: txn.date.toISOString().slice(0, 10),
        amount: txn.amount,
        description: txn.description,
      })
    }
    cursor = page.nextCursor ?? undefined
  } while (cursor)

  const statements: OpenStatement[] = []
  // Cartão sem limite ou ciclo configurado não tem fatura para sugerir.
  for (const card of accounts.filter((a) => a.type === 'CREDIT_CARD' && isCardConfigured(a))) {
    for (const s of await deps.listStatements(userId, card.id)) {
      if (s.open <= 0) continue
      statements.push({
        statementId: s.id,
        cardName: card.name,
        statementKey: s.statementKey,
        closingDate: s.closingDate.toISOString().slice(0, 10),
        dueDate: s.dueDate.toISOString().slice(0, 10),
        open: s.open,
      })
    }
  }

  const payments = suggestCardPayments(movements, statements)
  return { transfers: suggestTransfers(movements), payments }
}
