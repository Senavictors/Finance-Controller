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
  refundOf: { kind: FlexInputTx['kind']; excludeFromBudget: boolean } | null
}

/**
 * Converte para o contrato da engine (positivo = gasto). O estorno é gravado como `INCOME` com
 * `refundOfId`; quando o original é uma despesa, vira `EXPENSE` negativa (reduz o gasto) e herda
 * a exclusão do original. Demais entradas seguem como `INCOME` e a engine as ignora.
 */
export function toFlexTx(row: BudgetLedgerRow): FlexInputTx {
  const isExpenseRefund = row.kind === 'INCOME' && row.refundOf?.kind === 'EXPENSE'
  return {
    id: row.id,
    date: row.date,
    amountCents: -row.amount,
    categoryId: row.categoryId,
    kind: isExpenseRefund ? 'EXPENSE' : row.kind,
    status: row.status,
    excludeFromBudget:
      row.excludeFromBudget || (isExpenseRefund && row.refundOf!.excludeFromBudget),
  }
}
