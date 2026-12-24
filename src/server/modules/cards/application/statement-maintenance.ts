import type { LedgerTxn, LedgerUnitOfWork } from '@/server/modules/ledger'
import { desiredCardTxnStatus, desiredPaymentStatus } from '../domain/card-status'
import { getStatementStatus } from '../domain/statement-status'
import { computeStatementTotals } from '../domain/statement-totals'
import type { CardsContext, CardsDeps, StatementRow } from './ports'
import { toSummary, type StatementSummary } from './shared'

/**
 * Passos comuns a `syncCardStatuses` e `rebuildCardStatements`. Ambos exigem que as faturas do
 * cartão já estejam travadas pelo chamador.
 */

/** Kinds vinculados a uma fatura sem ação explícita. ADJUSTMENT (ex.: saldo inicial) fica fora. */
export const LINKABLE_KINDS: readonly string[] = ['EXPENSE', 'FEE', 'INTEREST', 'INCOME']

/**
 * Status para o qual o lançamento deve ser promovido por data; `null` se não há o que promover
 * (nunca rebaixa nem toca em `RECONCILED`/`CLEARED`).
 */
export function promotionFor(
  txn: LedgerTxn,
  statement: Pick<StatementRow, 'closingDate'> | undefined,
  today: Date,
): 'PENDING' | 'CLEARED' | null {
  if (txn.status === 'RECONCILED' || txn.status === 'CLEARED') return null
  let desired: 'PLANNED' | 'PENDING' | 'CLEARED'
  if (txn.kind === 'CARD_PAYMENT') {
    if (txn.amount <= 0) return null // a perna da origem muda junto com a do cartão
    desired = desiredPaymentStatus({ date: txn.date, today })
  } else if (statement) {
    desired = desiredCardTxnStatus({
      date: txn.date,
      statementClosingDate: statement.closingDate,
      today,
    })
  } else {
    return null
  }
  if (desired === 'PLANNED' || desired === txn.status) return null
  return desired
}

/**
 * Promove status por data (nunca rebaixa nem toca em `RECONCILED`/`CLEARED`). Atualiza `view`
 * com o status gravado.
 */
export async function promoteStatuses(
  uow: LedgerUnitOfWork,
  view: Map<string, LedgerTxn>,
  statementsById: ReadonlyMap<string, StatementRow>,
  today: Date,
): Promise<{ toPending: number; toCleared: number }> {
  let toPending = 0
  let toCleared = 0
  for (const txn of view.values()) {
    const statement = txn.statementId ? statementsById.get(txn.statementId) : undefined
    const desired = promotionFor(txn, statement, today)
    if (!desired) continue
    await uow.changeTransactionStatus(txn.id, desired)
    view.set(txn.id, { ...txn, status: desired })
    if (desired === 'PENDING') toPending += 1
    else toCleared += 1
  }
  return { toPending, toCleared }
}

/**
 * Recalcula em lote o cache (`totalAmount`, `paidAmount`, `status`) das faturas a partir de
 * `view` (uma passada, sem N+1) e grava só o que mudou.
 */
export async function refreshAllStatements(
  deps: CardsDeps,
  uow: LedgerUnitOfWork,
  ctx: CardsContext,
  rows: readonly StatementRow[],
  view: ReadonlyMap<string, LedgerTxn>,
): Promise<{ updatedIds: Set<string>; statements: StatementSummary[] }> {
  const grouped = new Map<string, LedgerTxn[]>()
  for (const txn of view.values()) {
    if (!txn.statementId) continue
    const list = grouped.get(txn.statementId) ?? []
    list.push(txn)
    grouped.set(txn.statementId, list)
  }
  const now = deps.clock()
  const updatedIds = new Set<string>()
  const statements: StatementSummary[] = []
  for (const row of [...rows].sort((a, b) => (a.statementKey < b.statementKey ? -1 : 1))) {
    const totals = computeStatementTotals(grouped.get(row.id) ?? [])
    const status = getStatementStatus({
      closingDate: row.closingDate,
      dueDate: row.dueDate,
      totalAmount: totals.net,
      paidAmount: totals.paid,
      now,
      timeZone: deps.timeZone,
    })
    let updated = row
    if (row.totalAmount !== totals.net || row.paidAmount !== totals.paid || row.status !== status) {
      updated = await deps.repo.updateStatementTotals(
        ctx.userId,
        row.id,
        { totalAmount: totals.net, paidAmount: totals.paid, status },
        uow.tx,
      )
      updatedIds.add(row.id)
    }
    statements.push(toSummary(updated, now, deps.timeZone))
  }
  return { updatedIds, statements }
}
