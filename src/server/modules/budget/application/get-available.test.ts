import { describe, expect, it } from 'vitest'
import type { DebtObligation } from '@/server/modules/debts'
import type { BudgetLedgerRow } from '../domain/ledger-rows'
import type { PlannedRow, StatementDue } from '../domain/due-items'
import { createInMemoryAvailableReader } from '../infra/in-memory-available-reader'
import type { InMemoryAvailableStore } from '../infra/in-memory-available-reader'
import { createInMemoryBudgetRepository } from '../infra/in-memory-budget-repository'
import { getAvailable } from './get-available'
import { getFlex } from './get-flex'
import type { AvailableDeps } from './ports'
import { upsertBudgetCycle } from './upsert-budget-cycle'

const USER = 'user-a'
const OTHER = 'user-b'
const TODAY = '2026-10-10'

const account = (userId: string, id: string, balance: number) => ({
  userId,
  id,
  overdraftLimitCents: 0,
  balanceClearedCents: balance,
  balancePendingCents: 0,
})

const planned = (
  userId: string,
  id: string,
  extra: Partial<PlannedRow> = {},
): PlannedRow & { userId: string } => ({
  userId,
  id,
  accountId: userId === USER ? 'cc' : 'cc-b',
  amountCents: -10_000,
  date: '2026-10-15',
  description: id,
  occurrenceKey: null,
  series: null,
  loanLink: null,
  counterpart: null,
  ...extra,
})

const statement = (userId: string, id: string): StatementDue & { userId: string } => ({
  userId,
  id,
  accountId: 'cartao',
  cardName: 'Cartão fictício',
  dueDate: '2026-10-20',
  totalCents: 30_000,
  paidCents: 0,
})

const obligation = (dueDate: string): DebtObligation => ({
  loanId: 'emp',
  loanName: 'Empréstimo',
  kind: 'PERSONAL',
  accountId: 'cc',
  categoryId: null,
  number: 1,
  installmentCount: 10,
  dueDate: new Date(`${dueDate}T12:00:00.000Z`),
  status: 'PENDING',
  amount: 20_000,
  lateCharges: { fee: 0, interest: 0, total: 0, days: 0 },
  amountDueNow: 20_000,
})

function setup(
  seed: Partial<InMemoryAvailableStore> = {},
  options: {
    obligations?: DebtObligation[]
    transactions?: Array<BudgetLedgerRow & { userId: string; isCardInstallment?: boolean }>
  } = {},
) {
  const budget = createInMemoryBudgetRepository({
    transactions: options.transactions ?? [],
  })
  const { reader } = createInMemoryAvailableReader({
    accounts: [account(USER, 'cc', 200_000), account(OTHER, 'cc-b', 999_999)],
    ...seed,
  })
  const asked: string[] = []
  const deps: AvailableDeps = {
    budget: {
      repo: budget.repo,
      income: {
        listIncomeRules: async () => [
          {
            id: 'r',
            payDay: 5,
            baseCents: 1,
            startDate: new Date('2026-01-01T12:00:00.000Z'),
            endDate: null,
          },
        ],
      },
    },
    reader,
    listDebtObligations: async (userId, { until }) => {
      asked.push(userId)
      return userId === USER ? (options.obligations ?? []).filter((o) => o.dueDate <= until) : []
    },
  }
  return { deps, asked }
}

const income = planned(USER, 'renda', {
  amountCents: 500_000,
  date: '2026-11-05',
  occurrenceKey: 'income:r:2026-11-05',
})

describe('getAvailable', () => {
  it('monta a entrada e devolve o que a tela Hoje mostra', async () => {
    const { deps } = setup(
      { planned: [income, planned(USER, 'luz')], statements: [statement(USER, 'f1')] },
      { obligations: [obligation('2026-10-25')] },
    )
    await upsertBudgetCycle(USER, { today: TODAY, flexCents: 100_000 }, deps.budget)
    const view = await getAvailable(USER, { today: TODAY }, deps)

    expect(view.nextIncomeDate).toBe('2026-11-05')
    expect(view.cycle).toMatchObject({ start: '2026-10-05', end: '2026-11-04' })
    expect(view.cashEndOfCycleCents).toBe(200_000 - 10_000 - 30_000 - 20_000)
    expect(view.freeCents).toBe(100_000)
    expect(view.dueItems.map((i) => i.id)).toEqual(['luz', 'f1', 'emp#1', 'renda'])
    expect(view.budget).toMatchObject({ isVirtual: false, flexCents: 100_000 })
    expect(view.outstanding).toEqual([])
    expect(JSON.parse(JSON.stringify(view))).toEqual(view)
  })

  it('orçamento não definido: flex zerado e ritmo nulo, com o gasto real exposto', async () => {
    const spent: BudgetLedgerRow & { userId: string } = {
      userId: USER,
      id: 't',
      date: '2026-10-06',
      amount: -5_000,
      categoryId: null,
      kind: 'EXPENSE',
      status: 'CLEARED',
      excludeFromBudget: false,
      refundOf: null,
    }
    const { deps } = setup({}, { transactions: [spent] })
    const view = await getAvailable(USER, { today: TODAY }, deps)
    expect(view).toMatchObject({ pace: null, freeCents: 0, nextIncomeDate: null, squeeze: null })
    expect(view.budget).toMatchObject({ isVirtual: true, flexCents: 0, spentFlexCents: 5_000 })
  })

  it('compra no cartão conta uma vez no caixa (fatura) e a parcela vencida entra no flex', async () => {
    const installment = {
      userId: USER,
      id: 'parcela',
      date: '2026-10-08',
      amount: -30_000,
      categoryId: null,
      kind: 'EXPENSE' as const,
      status: 'PLANNED' as const,
      excludeFromBudget: false,
      refundOf: null,
      isCardInstallment: true,
    }
    const { deps } = setup(
      {
        planned: [planned(USER, 'parcela', { accountId: 'cartao', amountCents: -30_000 })],
        statements: [statement(USER, 'f1')],
      },
      {
        transactions: [
          installment,
          { ...installment, id: 'futura', date: '2026-10-11' },
          { ...installment, id: 'avulsa', isCardInstallment: false },
        ],
      },
    )
    const view = await getAvailable(USER, { today: TODAY }, deps)
    expect(view.dueItems.map((i) => i.id)).toEqual(['f1'])
    expect(view.cashEndOfCycleCents).toBe(170_000)
    expect((await getFlex(USER, { today: TODAY }, deps.budget)).spentCents).toBe(30_000)
  })

  it('isola por usuário', async () => {
    const { deps, asked } = setup(
      {
        planned: [planned(OTHER, 'alheio'), planned(USER, 'meu')],
        statements: [statement(OTHER, 'f-b')],
      },
      { obligations: [obligation('2026-10-25')] },
    )
    const view = await getAvailable(USER, { today: TODAY }, deps)
    expect(view.dueItems.map((i) => i.id)).toEqual(['meu', 'emp#1'])
    expect(view.cashBreakdown.balanceCents).toBe(200_000)
    expect(asked).toEqual([USER])
  })

  it('parcela paga cujo previsto sobrou não reserva de novo; vencidos aparecem em outstanding', async () => {
    const { deps } = setup({
      planned: [
        planned(USER, 'paga', {
          series: { kind: 'LOAN_INSTALLMENT', loanId: 'emp', incomeRuleId: null, dayTolerance: 3 },
        }),
        planned(USER, 'na-tolerancia', { date: '2026-10-08' }),
        planned(USER, 'vencida', { date: '2026-10-01' }),
        { ...income, date: '2026-10-02' },
      ],
      settled: [{ userId: USER, loanId: 'emp', number: 1, dueDate: '2026-10-15' }],
      statements: [{ ...statement(USER, 'f-vencida'), dueDate: '2026-10-09' }],
    })
    const view = await getAvailable(USER, { today: TODAY }, deps)
    expect(view.dueItems.map((i) => i.id)).not.toContain('paga')
    expect(view.nextIncomeDate).toBe('2026-10-02')
    expect(view.outstanding.map((i) => [i.id, i.daysOverdue])).toEqual([
      ['vencida', 9],
      ['renda', 8],
      ['f-vencida', 1],
    ])
  })

  it('500 itens em menos de 300 ms (CA-10)', async () => {
    const rows = Array.from({ length: 500 }, (_, i) =>
      planned(USER, `item-${i}`, {
        date: `2026-10-${String(10 + (i % 20)).padStart(2, '0')}`,
        series: { kind: 'BILL', loanId: `emp-${i % 5}`, incomeRuleId: null, dayTolerance: 3 },
      }),
    )
    const { deps } = setup({ planned: [...rows, income] })
    const startedAt = performance.now()
    const view = await getAvailable(USER, { today: TODAY }, deps)
    expect(performance.now() - startedAt).toBeLessThan(300)
    expect(view.dueItems).toHaveLength(501)
  })
})
