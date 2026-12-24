/**
 * Parcelas por fatura (FC2-F3-06). Função pura: recebe as compras parceladas e devolve, por
 * `statementKey` (mês de vencimento), a soma e a quantidade das parcelas não antecipadas.
 *
 * A fatura de cada parcela é a do vínculo do ledger quando informado (`statementKeyByTxn`, para
 * respeitar lançamentos movidos pelo usuário); sem vínculo, a do ciclo (`getStatementCycle`) da
 * data original da parcela.
 */
import { getStatementCycle } from './statement-cycle'

export interface ScheduledInstallment {
  advanceId: string | null
  installmentNumber: number
  originalAmount: number
  originalDate: Date
  ledgerTransactionId: string
}

export interface ScheduledPurchase {
  id: string
  description: string
  installmentCount: number
  installments: readonly ScheduledInstallment[]
}

export interface InstallmentMonth {
  statementKey: string
  /** Soma das parcelas, centavos. */
  amount: number
  count: number
}

export interface BillingDays {
  closingDay: number
  dueDay: number
}

export function installmentStatementKey(
  installment: Pick<ScheduledInstallment, 'originalDate' | 'ledgerTransactionId'>,
  days: BillingDays,
  statementKeyByTxn?: ReadonlyMap<string, string>,
): string {
  return (
    statementKeyByTxn?.get(installment.ledgerTransactionId) ??
    getStatementCycle({ purchaseDate: installment.originalDate, ...days }).statementKey
  )
}

/** Meses posteriores a `afterKey` (a fatura atual), em ordem crescente. */
export function groupInstallmentsByStatement(
  purchases: readonly ScheduledPurchase[],
  options: BillingDays & {
    afterKey: string
    statementKeyByTxn?: ReadonlyMap<string, string>
  },
): InstallmentMonth[] {
  const months = new Map<string, InstallmentMonth>()
  for (const purchase of purchases) {
    for (const installment of purchase.installments) {
      if (installment.advanceId !== null) continue
      const key = installmentStatementKey(installment, options, options.statementKeyByTxn)
      if (key <= options.afterKey) continue
      const month = months.get(key) ?? { statementKey: key, amount: 0, count: 0 }
      month.amount += installment.originalAmount
      month.count += 1
      months.set(key, month)
    }
  }
  return [...months.values()].sort((a, b) => (a.statementKey < b.statementKey ? -1 : 1))
}
