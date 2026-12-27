/**
 * O que já está ligado a cada gasto (FC2-EX-22): partes de reembolsos mais estornos por
 * `refundOfId`, pela leitura única `refundParts`. É o que conta para o teto do gasto.
 */
import { refundParts } from '@/server/modules/reports/domain/refund'

import type { LedgerTxn } from '../domain/types'
import type { LedgerReader, TxnListFilter } from './ports'

type Reader = Pick<LedgerReader, 'listTransactions' | 'listRefundAllocations'>

export async function listAll(
  reader: Pick<LedgerReader, 'listTransactions'>,
  userId: string,
  filter: Omit<TxnListFilter, 'limit' | 'cursor'>,
): Promise<LedgerTxn[]> {
  const items: LedgerTxn[] = []
  let cursor: string | undefined
  do {
    const page = await reader.listTransactions(userId, {
      ...filter,
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return items
}

export interface LinkedToExpense {
  txn: LedgerTxn
  /** Quanto deste estorno ou reembolso está no gasto. */
  amountCents: number
}

/** Em número fixo de consultas, qualquer que seja a quantidade de gastos. */
export async function linkedToExpenses(
  reader: Reader,
  userId: string,
  expenses: ReadonlyArray<Pick<LedgerTxn, 'id' | 'amount'>>,
): Promise<Map<string, LinkedToExpense[]>> {
  const result = new Map<string, LinkedToExpense[]>(expenses.map((item) => [item.id, []]))
  if (expenses.length === 0) return result
  const ids = expenses.map((item) => item.id)
  const amounts = new Map(expenses.map((item) => [item.id, item.amount]))
  const [direct, allocations] = await Promise.all([
    listAll(reader, userId, { refundOfIds: ids }),
    reader.listRefundAllocations(userId, { expenseIds: ids }),
  ])
  // Quem tem partes vale só por elas, mesmo que o `refundOfId` tenha ficado preenchido.
  const split = new Set(
    (await reader.listRefundAllocations(userId, { refundIds: direct.map((txn) => txn.id) })).map(
      (item) => item.refundId,
    ),
  )
  for (const txn of direct) {
    if (split.has(txn.id)) continue
    const [part] = refundParts(txn, amounts.get(txn.refundOfId!))
    if (part) result.get(part.expenseId)?.push({ txn, amountCents: part.amountCents })
  }
  if (allocations.length === 0) return result
  const refunds = await listAll(reader, userId, {
    ids: [...new Set(allocations.map((item) => item.refundId))],
  })
  const byId = new Map(refunds.map((txn) => [txn.id, txn]))
  for (const { refundId, expenseId, amountCents } of allocations) {
    const txn = byId.get(refundId)
    if (txn) result.get(expenseId)?.push({ txn, amountCents })
  }
  return result
}

/** Só o que entrou (valor positivo) ocupa espaço no gasto. */
export const occupiedCents = (items: readonly LinkedToExpense[] = []) =>
  items.reduce((sum, item) => sum + Math.max(0, item.amountCents), 0)

export async function linkedCentsOf(
  reader: Reader,
  userId: string,
  expense: Pick<LedgerTxn, 'id' | 'amount'>,
): Promise<number> {
  return occupiedCents((await linkedToExpenses(reader, userId, [expense])).get(expense.id))
}

/** O lançamento é gasto com parte de reembolso, ou reembolso dividido em partes. */
export async function hasRefundAllocations(
  reader: {
    listRefundAllocations(by: {
      refundIds?: readonly string[]
      expenseIds?: readonly string[]
    }): Promise<readonly unknown[]>
  },
  id: string,
): Promise<boolean> {
  return (
    (await reader.listRefundAllocations({ expenseIds: [id] })).length > 0 ||
    (await reader.listRefundAllocations({ refundIds: [id] })).length > 0
  )
}
