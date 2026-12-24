/** Rótulos e formatação da tela Planejar (sem regra de negócio). */
import type { AllocationKey, BudgetBucket, PlanSource } from '@/server/modules/budget'
import type { GoalKind } from '@/server/modules/goals'
import type { SeriesKind } from '@/server/modules/recurring'
import type { LoanKind } from '@/server/modules/debts'

export const ALLOCATION_STYLE: Record<AllocationKey, { label: string; color: string }> = {
  FIXED: { label: 'Fixas', color: 'var(--fc-cat-8)' },
  INSTALLMENTS: { label: 'Parcelas', color: 'var(--fc-debt)' },
  DAS: { label: 'DAS', color: 'var(--fc-info)' },
  NON_MONTHLY: { label: 'Não mensais', color: 'var(--fc-cat-7)' },
  FLEX: { label: 'Flex', color: 'var(--fc-iris)' },
  RESERVE: { label: 'Reserva', color: 'var(--fc-in)' },
}

export const SERIES_KIND_LABEL: Record<SeriesKind, string> = {
  BILL: 'Conta',
  SUBSCRIPTION: 'Assinatura',
  INCOME: 'Entrada',
  TRANSFER: 'Transferência',
  LOAN_INSTALLMENT: 'Parcela',
  TAX: 'Imposto',
}

export const LOAN_KIND_LABEL: Record<LoanKind, string> = {
  CONSIGNADO: 'Consignado',
  PERSONAL: 'Empréstimo pessoal',
  OVERDRAFT: 'Cheque especial',
  CARD_REVOLVING: 'Rotativo do cartão',
  CARD_REFINANCE: 'Parcelamento de fatura',
  PIX_CREDIT: 'Pix no crédito',
}

export const BUCKET_LABEL: Record<BudgetBucket, string> = {
  FIXED: 'Fixa',
  NON_MONTHLY: 'Não mensal',
  FLEX: 'Vigiada',
}

export const GOAL_KIND_LABEL: Record<GoalKind, string> = {
  RESERVE: 'Reserva',
  PRIORITY: 'Prioridade',
  WISH: 'Desejo',
  DEBT_PAYOFF: 'Quitação',
}

export const SOURCE_LABEL: Record<PlanSource, string> = {
  BUDGET: 'orçamento',
  INCOME: 'renda',
  MEI: 'DAS e teto do MEI',
  RECURRING: 'contas fixas',
  OUTSTANDING: 'atrasados',
  DEBTS: 'dívidas',
  GOALS: 'metas',
  ACCOUNTS: 'contas e categorias',
}

/** `mm/aaaa`. */
export const monthYear = (date: string) => `${date.slice(5, 7)}/${date.slice(0, 4)}`

/** `dd/mm/aaaa`. */
export const fullDate = (date: string) =>
  `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`

/** Fração mensal -> `8,00% a.m.`. */
export const monthlyRateLabel = (rate: number) =>
  `${(rate * 100).toFixed(2).replace('.', ',')}% a.m.`

export const decimal1 = (value: number) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export const INPUT_CLASS =
  'fc-text-body min-h-fc-touch w-full rounded-fc-sm border border-fc-rim bg-fc-glass px-4 text-fc-text outline-none placeholder:text-fc-text-3 focus-visible:border-fc-iris aria-invalid:border-fc-out'
