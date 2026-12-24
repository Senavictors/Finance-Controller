/**
 * Pré-visualização de um rascunho (FC2-F2-03): em qual fatura cai, o cronograma de parcelas e se
 * pesa no caixa deste ciclo. Puro: o ciclo de fatura vem do módulo de cartões (ADR-008).
 */
import { buildInstallmentSchedule, getStatementCycle } from '@/server/modules/cards'
import type { CycleBounds } from './cycle'

export interface PreviewAccount {
  type: string
  closingDay: number | null
  dueDay: number | null
  /** `null` também deixa o cartão sem configuração (o módulo de cartões exige o limite). */
  creditLimit?: number | null
}

export interface PreviewInput {
  kind: 'EXPENSE' | 'INCOME' | 'TRANSFER'
  isRefund: boolean
  amountCents: number
  installments: { count: number } | null
  date: string
  today: string
  account: PreviewAccount
  cycle: CycleBounds
}

export interface PreviewStatement {
  key: string
  closingDate: string
  dueDate: string
  /** É a fatura que recebe uma compra feita hoje. */
  isCurrent: boolean
  daysUntilDue: number
}

export interface PreviewInstallment {
  n: number
  amountCents: number
  date: string
  statementKey: string
  dueDate: string
}

export interface CapturePreview {
  status: 'CLEARED' | 'PLANNED'
  statement: PreviewStatement | null
  /** Só em cartão (à vista tem uma entrada). */
  schedule: PreviewInstallment[]
  impactsCycleCash: boolean
  cardNotConfigured: boolean
}

const noonUtc = (day: string) => new Date(`${day}T12:00:00.000Z`)
const isoDay = (date: Date) => date.toISOString().slice(0, 10)

export function previewCapture(input: PreviewInput): CapturePreview {
  const { account, today } = input
  const status = input.date <= today ? 'CLEARED' : 'PLANNED'

  if (account.type !== 'CREDIT_CARD') {
    return {
      status,
      statement: null,
      schedule: [],
      impactsCycleCash: true,
      cardNotConfigured: false,
    }
  }
  const { closingDay, dueDay } = account
  if (closingDay === null || dueDay === null || account.creditLimit === null) {
    return {
      status,
      statement: null,
      schedule: [],
      impactsCycleCash: false,
      cardNotConfigured: true,
    }
  }

  const cycleOf = (date: Date) => getStatementCycle({ purchaseDate: date, closingDay, dueDay })
  const items = buildInstallmentSchedule(
    input.amountCents,
    input.installments?.count ?? 1,
    noonUtc(input.date),
  )
  const schedule = items.map((item) => {
    const cycle = cycleOf(item.date)
    return {
      n: item.installmentNumber,
      amountCents: item.amount,
      date: isoDay(item.date),
      statementKey: cycle.statementKey,
      dueDate: isoDay(cycle.dueDate),
    }
  })

  const first = cycleOf(items[0]!.date)
  const dueDate = isoDay(first.dueDate)
  return {
    status,
    statement: {
      key: first.statementKey,
      closingDate: isoDay(first.closingDate),
      dueDate,
      isCurrent: first.statementKey === cycleOf(noonUtc(today)).statementKey,
      daysUntilDue: Math.round((first.dueDate.getTime() - noonUtc(today).getTime()) / 86_400_000),
    },
    schedule,
    impactsCycleCash: dueDate <= input.cycle.end,
    cardNotConfigured: false,
  }
}
