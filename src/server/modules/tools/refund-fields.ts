/** Campos de estorno que as tools acrescentam a um lançamento (FC2-EX-22). Só formatam. */
import { refundRole, refundSummary, type ReportTxn } from '@/server/modules/reports'
import type { LinkedExpense, LinkedRefundLine } from '@/server/modules/reports/domain/types'

import { reais, toDay } from './kit'

export const expenseRef = (expense: LinkedExpense) => ({
  id: expense.id,
  data: toDay(expense.date),
  descricao: expense.description,
  valor: reais(expense.amount),
})

export const refundRef = (refund: LinkedRefundLine) => ({
  id: refund.id,
  data: toDay(refund.date),
  descricao: refund.description,
  valor: reais(refund.amount),
  papel: refund.role,
})

export function refundedFields(amount: number, refunds: readonly LinkedRefundLine[]) {
  const summary = refundSummary(amount, refunds)
  if (!summary) return {}
  return {
    estornos: refunds.map(refundRef),
    situacaoDeEstorno: summary.situation,
    valorDevolvido: reais(summary.returnedCents),
    valorQueFicou: reais(summary.remainingCents),
  }
}

export function refundFields(txn: ReportTxn) {
  const role = refundRole(txn)
  return {
    ...(role ? { papel: role } : {}),
    ...(txn.refundOf ? { estornoDe: expenseRef(txn.refundOf) } : {}),
    ...refundedFields(txn.amount, txn.refunds ?? []),
  }
}
