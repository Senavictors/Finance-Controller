import type { AccountType } from '@/server/modules/accounts'
import { isCardPaymentCredit, REFUND_TAG } from '@/server/modules/reports/domain/shared'
import type { FlexInputTx } from './types'

/** Lançamento como lido do ledger: valor ASSINADO (saída < 0). */
export interface BudgetLedgerRow {
  id: string
  /** `YYYY-MM-DD`. */
  date: string
  amount: number
  categoryId: string | null
  kind: FlexInputTx['kind']
  status: NonNullable<FlexInputTx['status']>
  excludeFromBudget: boolean
  /** Lançamento original quando este é um estorno (`refundOfId`). */
  refundOf: {
    kind: FlexInputTx['kind']
    excludeFromBudget: boolean
    categoryId?: string | null
  } | null
  /** Tags, descrição e tipo da conta identificam o estorno importado, que não tem `refundOfId`. */
  tags?: readonly string[]
  description?: string
  accountType?: AccountType
}

/**
 * Estorno importado: `ADJUSTMENT` com a tag de estorno. Sem a tag é ajuste de conferência de
 * saldo; crédito no cartão que é pagamento de fatura também não abate (mesmo critério dos
 * relatórios).
 */
function isImportedRefund(row: BudgetLedgerRow): boolean {
  if (row.kind !== 'ADJUSTMENT' || !row.tags?.includes(REFUND_TAG)) return false
  return !(
    row.accountType &&
    isCardPaymentCredit({
      kind: row.kind,
      amount: row.amount,
      description: row.description ?? '',
      account: { type: row.accountType },
    })
  )
}

/**
 * Converte para o contrato da engine (positivo = gasto). O estorno é gravado como `INCOME` com
 * `refundOfId`; quando o original é uma despesa, vira `EXPENSE` negativa (reduz o gasto) e herda
 * a exclusão do original. O estorno importado (ver `isImportedRefund`) também vira `EXPENSE`
 * negativa. Vinculado, herda a categoria e a exclusão do gasto (FC2-EX-20 e 22); vinculado a
 * tarifa ou juros, que o flex não conta, não abate. Demais entradas e ajustes mantêm o tipo e a
 * engine os ignora.
 */
export function toFlexTx(row: BudgetLedgerRow): FlexInputTx {
  const isExpenseRefund = row.kind === 'INCOME' && row.refundOf?.kind === 'EXPENSE'
  const imported = isImportedRefund(row) && (row.refundOf?.kind ?? 'EXPENSE') === 'EXPENSE'
  const refund = isExpenseRefund || imported
  const linked = refund ? (row.refundOf?.categoryId ?? null) : null
  // Fora do cartão a entrada vinculada pode ter categoria de receita: vale a do gasto.
  const preferExpense = isExpenseRefund && row.accountType !== 'CREDIT_CARD'
  return {
    id: row.id,
    date: row.date,
    amountCents: -row.amount,
    categoryId: preferExpense ? (linked ?? row.categoryId) : (row.categoryId ?? linked),
    kind: refund ? 'EXPENSE' : row.kind,
    status: row.status,
    excludeFromBudget:
      row.excludeFromBudget || (refund && row.refundOf?.excludeFromBudget === true),
  }
}
