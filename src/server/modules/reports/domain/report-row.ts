/** Linha do ledger (com a categoria e os vínculos de estorno) para o `ReportTxn`. Domínio puro. */
import { REFUNDABLE_EXPENSE_KINDS, isRefund, refundRole } from './refund'
import type { LinkedExpense, ReportCategoryRef, ReportTxn } from './types'

type CategoryRow = ReportCategoryRef & { parent: ReportCategoryRef | null }

type RefundRow = LinkedExpense & {
  kind: string
  status: string
  tags: string[]
  occurrenceKey?: string | null
  account: { type: string }
}

export type ReportRow = Omit<ReportTxn, 'category' | 'rootCategory' | 'refundOf' | 'refunds'> & {
  category: CategoryRow | null
  /** Gasto que o estorno desfaz (`refundOfId`). */
  refundOf?:
    | (Partial<LinkedExpense> & { excludeFromBudget: boolean; category: CategoryRow | null })
    | null
  /** Lançamentos vinculados a este (`refundOfId` = este). */
  refunds?: RefundRow[]
}

const refOf = ({ id, key, name, icon, colorKey, nature }: ReportCategoryRef) => ({
  id,
  key,
  name,
  icon,
  colorKey,
  nature,
})

function linkedRefunds(expenseId: string, rows: readonly RefundRow[]) {
  return rows
    .flatMap((item) => {
      const role = refundRole({ ...item, refundOfId: expenseId })
      return role && item.status !== 'PLANNED'
        ? [
            {
              id: item.id,
              date: item.date,
              amount: item.amount,
              description: item.description,
              role,
            },
          ]
        : []
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime())
}

/**
 * O estorno vinculado acompanha a categoria e a exclusão do gasto (FC2-EX-20 e 22). No cartão e
 * no ajuste vale a categoria própria, se houver; a entrada vinculada fora do cartão pode ter
 * categoria de receita, então usa a do gasto.
 */
export function toReportTxn({ refundOf, refunds, category: own, ...row }: ReportRow): ReportTxn {
  const inherits = isRefund(row) ? refundOf : null
  const preferExpense = row.kind === 'INCOME' && row.account.type !== 'CREDIT_CARD'
  const chosen = (preferExpense ? (inherits?.category ?? own) : (own ?? inherits?.category)) ?? null
  const category = chosen ? refOf(chosen) : null
  const linked =
    REFUNDABLE_EXPENSE_KINDS.includes(row.kind) && row.amount < 0
      ? linkedRefunds(row.id, refunds ?? [])
      : []

  return {
    ...row,
    excludeFromBudget: row.excludeFromBudget || inherits?.excludeFromBudget === true,
    category,
    rootCategory: chosen?.parent ?? category,
    ...(refundOf?.id
      ? {
          refundOf: {
            id: refundOf.id,
            date: refundOf.date!,
            amount: refundOf.amount!,
            description: refundOf.description!,
          },
        }
      : {}),
    ...(linked.length > 0 ? { refunds: linked } : {}),
  }
}
