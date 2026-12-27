/** Linha do ledger (com a categoria e os vínculos de estorno) para o `ReportTxn`. Domínio puro. */
import {
  REFUNDABLE_EXPENSE_KINDS,
  isRefund,
  missingCents,
  refundParts,
  refundRole,
  splitRefund,
  type RefundPart,
} from './refund'
import type { LinkedExpense, ReportCategoryRef, ReportTxn } from './types'

type CategoryRow = ReportCategoryRef & { parent: ReportCategoryRef | null }

type ExpenseRow = Partial<LinkedExpense> & {
  excludeFromBudget: boolean
  category: CategoryRow | null
  account?: { name: string }
}

type RefundRow = LinkedExpense & {
  kind: string
  status: string
  tags: string[]
  occurrenceKey?: string | null
  account: { type: string }
  refundAllocations?: readonly unknown[]
}

export type ReportRow = Omit<
  ReportTxn,
  | 'category'
  | 'rootCategory'
  | 'refundOf'
  | 'refunds'
  | 'allocations'
  | 'parts'
  | 'shares'
  | 'missingCents'
> & {
  category: CategoryRow | null
  /** Gasto que o estorno desfaz (`refundOfId`). */
  refundOf?: ExpenseRow | null
  /** Partes deste reembolso. */
  refundAllocations?: Array<RefundPart & { expense: ExpenseRow }>
  /** Lançamentos vinculados a este (`refundOfId` = este). */
  refunds?: RefundRow[]
  /** Partes de reembolsos ligadas a este gasto. */
  expenseAllocations?: Array<{ amountCents: number; refund: RefundRow }>
}

const refOf = ({ id, key, name, icon, colorKey, nature }: ReportCategoryRef) => ({
  id,
  key,
  name,
  icon,
  colorKey,
  nature,
})

const categoryRefs = (row: CategoryRow | null) => {
  const category = row ? refOf(row) : null
  return { category, rootCategory: row?.parent ?? category }
}

/** Estornos e reembolsos do gasto, cada um com o valor da parte que cabe a ele. */
function linkedRefunds(
  expense: { id: string; amount: number },
  direct: readonly RefundRow[],
  allocated: ReadonlyArray<{ amountCents: number; refund: RefundRow }>,
) {
  const entries = [
    ...direct
      .filter((item) => !item.refundAllocations?.length)
      .map((item) => ({
        item,
        parts: refundParts({ amount: item.amount, refundOfId: expense.id }, expense.amount),
      })),
    ...allocated.map(({ amountCents, refund }) => ({
      item: refund,
      parts: refundParts({
        amount: refund.amount,
        allocations: [{ expenseId: expense.id, amountCents }],
      }),
    })),
  ]
  return entries
    .flatMap(({ item, parts }) => {
      const role = refundRole({ ...item, allocations: parts })
      return role && item.status !== 'PLANNED'
        ? parts.map((part) => ({
            id: item.id,
            date: item.date,
            amount: part.amountCents,
            description: item.description,
            role,
          }))
        : []
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime())
}

/**
 * O estorno vinculado acompanha a categoria e a exclusão do gasto (FC2-EX-20 e 22). No cartão e
 * no ajuste vale a categoria própria, se houver; a entrada vinculada fora do cartão pode ter
 * categoria de receita, então usa a do gasto. A exclusão do gasto vale nos totais (`shares`), não
 * na linha: o estorno continua na lista.
 */
export function toReportTxn({
  refundOf,
  refunds,
  refundAllocations,
  expenseAllocations,
  category: own,
  ...row
}: ReportRow): ReportTxn {
  const allocations = (refundAllocations ?? []).map(({ expenseId, amountCents }) => ({
    expenseId,
    amountCents,
  }))
  const base = { ...row, ...(allocations.length > 0 ? { allocations } : {}) }
  const expenses = new Map<string, ExpenseRow>()
  if (row.refundOfId && refundOf) expenses.set(row.refundOfId, refundOf)
  for (const item of refundAllocations ?? []) expenses.set(item.expenseId, item.expense)

  const parts = refundParts(base, refundOf?.amount)
  const preferExpense = row.kind === 'INCOME' && row.account.type !== 'CREDIT_CARD'
  const pieces = (isRefund(base) ? splitRefund(row.amount, parts) : []).map((piece) => {
    const expense = piece.expenseId ? expenses.get(piece.expenseId) : undefined
    const chosen = preferExpense ? (expense?.category ?? own) : (own ?? expense?.category)
    return {
      linked: piece.expenseId !== null,
      amount: piece.amountCents,
      chosen: chosen ?? null,
      excluded: row.excludeFromBudget || expense?.excludeFromBudget === true,
    }
  })
  // A linha mostra a categoria dos gastos ligados quando é uma só.
  const linkedPieces = pieces.filter((piece) => piece.linked)
  const sameCategory = new Set(linkedPieces.map((piece) => piece.chosen?.id)).size === 1
  const shown = (sameCategory ? linkedPieces[0]!.chosen : own) ?? null
  const split = pieces.length > 1 || (pieces[0]?.excluded === true && !row.excludeFromBudget)

  const linkedParts = parts
    .flatMap((part) => {
      const expense = expenses.get(part.expenseId)
      if (!expense?.date) return []
      return [
        {
          amountCents: part.amountCents,
          expense: {
            id: part.expenseId,
            date: expense.date,
            amount: expense.amount!,
            description: expense.description!,
            accountName: expense.account?.name ?? '',
          },
        },
      ]
    })
    .sort(
      (a, b) =>
        a.expense.date.getTime() - b.expense.date.getTime() ||
        a.expense.id.localeCompare(b.expense.id),
    )
  const first = linkedParts[0]?.expense
  const reimbursement = refundRole(base) === 'reembolso' && row.status !== 'PLANNED'

  const linked =
    REFUNDABLE_EXPENSE_KINDS.includes(row.kind) && row.amount < 0
      ? linkedRefunds(row, refunds ?? [], expenseAllocations ?? [])
      : []

  return {
    ...base,
    ...categoryRefs(shown),
    ...(split
      ? {
          shares: pieces.map((piece) => ({
            amount: piece.amount,
            ...categoryRefs(piece.chosen),
            excludeFromBudget: piece.excluded,
          })),
        }
      : {}),
    ...(first
      ? {
          refundOf: {
            id: first.id,
            date: first.date,
            amount: first.amount,
            description: first.description,
          },
          parts: linkedParts,
        }
      : {}),
    ...(reimbursement ? { missingCents: missingCents(row.amount, parts) } : {}),
    ...(linked.length > 0 ? { refunds: linked } : {}),
  }
}
