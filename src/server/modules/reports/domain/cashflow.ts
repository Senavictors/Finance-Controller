/**
 * Visão de caixa: o que entrou e saiu das contas de dinheiro, mês a mês. Compra no cartão só pesa
 * quando a fatura é paga (`CARD_PAYMENT`); transferências e ajustes de saldo nunca entram.
 */
import { monthsBetween } from './analyze'
import { isRefund, isSettled, isWithin } from './shared'
import type { ReportTxn } from './types'

/** Espelha `CASH_TYPES` de contas, sem acoplar o domínio ao módulo. */
const CASH_ACCOUNT_TYPES = new Set(['CHECKING', 'SAVINGS', 'WALLET', 'BUSINESS'])
const CASH_KINDS = new Set(['INCOME', 'EXPENSE', 'FEE', 'INTEREST', 'CARD_PAYMENT'])

export interface CashflowMonth {
  month: string
  inflow: number
  outflow: number
  /** Parte das entradas que é estorno ou reembolso, e não renda. */
  refunds: number
  net: number
  /** Soma dos resultados desde o começo do período (não é o saldo das contas). */
  cumulative: number
  count: number
}

export interface Cashflow {
  months: CashflowMonth[]
  totals: { inflow: number; outflow: number; refunds: number; net: number; count: number }
}

export function buildCashflow(
  txns: readonly ReportTxn[],
  period: { from: string; to: string },
): Cashflow {
  const months = new Map<string, CashflowMonth>(
    monthsBetween(period.from, period.to).map((month) => [
      month,
      { month, inflow: 0, outflow: 0, refunds: 0, net: 0, cumulative: 0, count: 0 },
    ]),
  )
  for (const txn of txns) {
    if (!isSettled(txn) || !CASH_ACCOUNT_TYPES.has(txn.account.type)) continue
    if (!CASH_KINDS.has(txn.kind) && !(isRefund(txn) && txn.amount > 0)) continue
    if (!isWithin(txn.date, period)) continue
    const bucket = months.get(txn.date.toISOString().slice(0, 7))
    if (!bucket) continue
    if (txn.amount > 0 && isRefund(txn)) bucket.refunds += txn.amount
    if (txn.amount > 0) bucket.inflow += txn.amount
    else bucket.outflow -= txn.amount
    bucket.count += 1
  }

  const totals = { inflow: 0, outflow: 0, refunds: 0, net: 0, count: 0 }
  for (const bucket of months.values()) {
    bucket.net = bucket.inflow - bucket.outflow
    totals.inflow += bucket.inflow
    totals.outflow += bucket.outflow
    totals.refunds += bucket.refunds
    totals.net += bucket.net
    totals.count += bucket.count
    bucket.cumulative = totals.net
  }
  return { months: [...months.values()], totals }
}
