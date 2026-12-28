/**
 * Dados de leitura das análises de recorrência (FC2-EX-24): sugestões, saúde das séries, resumo do
 * ciclo e peso por mês. Espelho simples do banco; datas `YYYY-MM-DD`, centavos inteiros.
 */
import type { SeriesKind } from './series'

export interface RecurrenceTxn {
  id: string
  accountId: string
  kind: string
  status: 'PLANNED' | 'PENDING' | 'CLEARED' | 'RECONCILED'
  source: string
  /** Assinado. */
  amountCents: number
  date: string
  description: string
  rawDescription: string | null
  categoryId: string | null
  merchantId: string | null
  seriesId: string | null
  occurrenceKey: string | null
  importHash: string | null
  userLocked: Record<string, boolean>
  statementId: string | null
  /** Conta da outra perna, em transferências e pagamentos de fatura. */
  counterpartAccountId: string | null
  tags: string[]
  /** Quanto do gasto voltou por estorno ou reembolso ligado (módulo). */
  refundedCents: number
  /** Parcela de compra no cartão (`count` 1 = à vista). */
  installment: { purchaseId: string; number: number; count: number; description: string } | null
  /** Parcela de empréstimo paga por este lançamento. */
  loanInstallment: boolean
  goalContribution: boolean
}

export interface RecurrenceSeries {
  id: string
  name: string
  kind: SeriesKind
  accountId: string
  toAccountId: string | null
  categoryId: string | null
  merchantId: string | null
  loanId: string | null
  /** Assinado. */
  amountCents: number
  amountTolerancePct: number
  dayTolerance: number
  rrule: string
  dtstart: string
  until: string | null
  autoConfirm: boolean
  isActive: boolean
  materializedUntil: string | null
}

export interface RecurrenceAccount {
  id: string
  name: string
  type: string
}

export interface RecurrenceStatement {
  id: string
  dueDate: string
  totalCents: number
  paidCents: number
}

export interface RecurrenceLoanInstallment {
  loanId: string
  loanName: string
  accountId: string | null
  number: number
  count: number | null
  dueDate: string
  amountCents: number
  status: 'PENDING' | 'PAID' | 'SKIPPED'
  paidAmountCents: number | null
}
