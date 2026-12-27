/** Regras comuns aos relatórios de caixa, consumo e juros. */
import { isRefund } from './refund'
import type { ReportTxn } from './types'

export { isCardPaymentCredit, isRefund, REFUND_TAG } from './refund'

/**
 * O lançamento como os totais o enxergam: ele mesmo ou, no reembolso dividido (e no estorno de
 * gasto fora do orçamento), uma linha por parte mais a sobra. O `id` se repete.
 */
export function abatementEntries(txn: ReportTxn): ReportTxn[] {
  const { shares, ...line } = txn
  return shares ? shares.map((share) => ({ ...line, ...share })) : [txn]
}

export const dayOf = (date: Date) => date.toISOString().slice(0, 10)

export const isWithin = (date: Date, range: { from: string; to: string }) => {
  const day = dayOf(date)
  return day >= range.from && day <= range.to
}

export const isSettled = (txn: ReportTxn) => txn.status === 'CLEARED' || txn.status === 'RECONCILED'

/** Variação percentual com uma casa; null quando não há base de comparação. */
export function deltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

/** Fatia de cada valor sobre a soma dos positivos (um grupo só com estornos vale 0). */
export function shareOf(value: number, values: readonly number[]): number {
  const whole = values.reduce((sum, item) => sum + Math.max(0, item), 0)
  return whole > 0 ? Math.max(0, value) / whole : 0
}

/**
 * Visão de consumo (centavos; positivo gasta, negativo estorna): compras pela data, inclusive no
 * cartão e parcela a parcela. Juros, tarifas, transferências e pagamento de fatura ficam de fora;
 * previstos também.
 */
export function consumptionOf(txn: ReportTxn): number {
  if (txn.excludeFromBudget || txn.status === 'PLANNED') return 0
  // Devolução de tarifa ou juros fica fora, como o gasto que ela desfaz.
  if (txn.expenseKind === 'FEE' || txn.expenseKind === 'INTEREST') return 0
  if (txn.kind === 'EXPENSE' || isRefund(txn)) return -txn.amount
  return 0
}
