/** Fábricas sintéticas e dependências em memória das análises de recorrência (só testes). */
import type { DebtObligation } from '@/server/modules/debts'

import type {
  RecurrenceLoanInstallment,
  RecurrenceStatement,
  RecurrenceTxn,
} from '../domain/recurrence-data'
import type { SeriesRecord } from './ports'
import type { Dismissal, RecurrenceInsightDeps } from './insight-ports'

export const TODAY = '2026-12-20'
const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

let seq = 0

export function txn(
  date: string,
  cents: number,
  description = 'SINTETICO Stream',
  over: Partial<RecurrenceTxn> = {},
): RecurrenceTxn {
  seq += 1
  return {
    id: `t${String(seq).padStart(4, '0')}`,
    accountId: 'conta',
    kind: 'EXPENSE',
    status: 'CLEARED',
    source: 'IMPORT',
    amountCents: -cents,
    date,
    description,
    rawDescription: null,
    categoryId: null,
    merchantId: null,
    seriesId: null,
    occurrenceKey: null,
    importHash: `hash-${seq}`,
    userLocked: {},
    statementId: null,
    counterpartAccountId: null,
    tags: [],
    refundedCents: 0,
    installment: null,
    loanInstallment: false,
    goalContribution: false,
    ...over,
  }
}

/** Uma cobrança por mês em setembro, outubro e novembro de 2026. */
export const monthly = (cents = 3000, description?: string, over?: Partial<RecurrenceTxn>) =>
  ['2026-09-10', '2026-10-10', '2026-11-10'].map((date) => txn(date, cents, description, over))

export function series(over: Partial<SeriesRecord> & { id: string }): SeriesRecord {
  return {
    userId: 'u',
    kind: 'SUBSCRIPTION',
    name: 'Sintetico cadastro',
    accountId: 'conta',
    toAccountId: null,
    categoryId: null,
    merchantId: null,
    amount: -3000,
    amountTolerancePct: 10,
    dayTolerance: 3,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=10',
    dtstart: noon('2026-01-10'),
    until: null,
    autoConfirm: false,
    isActive: true,
    materializedUntil: null,
    incomeRuleId: null,
    loanId: null,
    createdAt: noon('2026-01-01'),
    updatedAt: noon('2026-01-01'),
    ...over,
  }
}

export function loanInstallment(
  over: Partial<RecurrenceLoanInstallment> = {},
): RecurrenceLoanInstallment {
  return {
    loanId: 'emp',
    loanName: 'Sintetico emprestimo',
    accountId: 'conta',
    number: 1,
    count: 3,
    dueDate: '2026-12-15',
    amountCents: 50_000,
    status: 'PENDING',
    paidAmountCents: null,
    ...over,
  }
}

export const ACCOUNTS = [
  { id: 'conta', name: 'Sintetico conta', type: 'CHECKING' },
  { id: 'cartao', name: 'Sintetico cartao', type: 'CREDIT_CARD' },
  { id: 'terceiro', name: 'Sintetico terceiro', type: 'WALLET' },
  { id: 'reserva', name: 'Sintetico reserva', type: 'SAVINGS' },
  { id: 'meta', name: 'Sintetico meta', type: 'CHECKING' },
]

export interface World {
  txns: RecurrenceTxn[]
  series: SeriesRecord[]
  loanInstallments: RecurrenceLoanInstallment[]
  statements: RecurrenceStatement[]
  obligations: DebtObligation[]
  dismissals: Dismissal[]
}

export function makeDeps(world: Partial<World> = {}) {
  const state: World = {
    txns: [],
    series: [],
    loanInstallments: [],
    statements: [],
    obligations: [],
    dismissals: [],
    ...world,
  }
  const deps: RecurrenceInsightDeps = {
    reader: {
      listTransactions: async (_userId, { from }) => state.txns.filter((t) => t.date >= from),
      listAccounts: async () => ACCOUNTS,
      listCategories: async () => [{ id: 'cat', name: 'Sintetico categoria' }],
      listMerchants: async () => [],
      listStatements: async () => state.statements,
      listLoanInstallments: async () => state.loanInstallments,
      listGoalAccountIds: async () => ['meta'],
    },
    series: { listSeries: async () => state.series },
    dismissals: {
      list: async () => [...state.dismissals],
      add: async (_userId, item) => {
        const current = state.dismissals.find((d) => d.chave === item.chave)
        if (current) return current
        state.dismissals.push(item)
        return item
      },
      remove: async (_userId, chave) => {
        const before = state.dismissals.length
        state.dismissals = state.dismissals.filter((d) => d.chave !== chave)
        return state.dismissals.length < before
      },
    },
    clock: () => noon(TODAY),
    resolveCycle: async () => ({ start: '2026-12-01', end: '2026-12-31' }),
    listDebtObligations: async () => state.obligations,
  }
  return { deps, state }
}
