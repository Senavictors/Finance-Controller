import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallmentDetail } from '@/server/modules/debts'
import type { GoalView } from '@/server/modules/goals'
import type { SeriesView } from '@/server/modules/recurring'
import type { BudgetLedgerRow } from '../domain/ledger-rows'
import { createInMemoryBudgetRepository } from '../infra/in-memory-budget-repository'
import { getPlan, type PlanDeps } from './get-plan'
import { upsertBudgetCycle } from './upsert-budget-cycle'
import { upsertBudgetLine } from './upsert-budget-line'

// Valores fictícios. Ciclo de renda com pagamento no dia 5: 05/12 a 04/01.
const USER = 'user-a'
const TODAY = '2026-12-10'
const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

const tx = (date: string, amount: number): BudgetLedgerRow & { userId: string } => ({
  userId: USER,
  id: `t-${date}-${amount}`,
  date,
  amount: -amount,
  categoryId: 'mercado',
  kind: 'EXPENSE',
  status: 'CLEARED',
  excludeFromBudget: false,
  refundOf: null,
})

const series = (overrides: Partial<SeriesView>) =>
  ({
    id: 's1',
    kind: 'BILL',
    name: 'Internet',
    accountId: 'acc',
    amount: -10_000,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=10',
    dtstart: '2026-01-10',
    until: null,
    nextDate: '2026-12-10',
    isActive: true,
    loanId: null,
    ...overrides,
  }) as SeriesView

const debt = (id: string, monthlyRate: number, outstanding: number) => ({
  id,
  name: `Dívida ${id}`,
  kind: 'CONSIGNADO' as const,
  outstanding,
  monthlyRate,
  annualRate: 0,
  monthlyInterestCost: Math.round(outstanding * monthlyRate),
  installmentsLeft: 1,
  payoffDate: noon('2027-03-10'),
  overdueCount: 0,
  overdueAmount: 0,
  assumptions: [],
})

const installment = (dueDate: string, status: string, amount: number) =>
  ({
    dueDate: noon(dueDate),
    status,
    amountCents: amount,
    amountDueNow: status === 'PAID' ? 0 : amount,
    paidAmountCents: status === 'PAID' ? amount : null,
  }) as InstallmentDetail

async function setup(overrides: Partial<PlanDeps> = {}) {
  const { repo, store } = createInMemoryBudgetRepository({
    categories: [
      {
        userId: USER,
        id: 'mercado',
        name: 'Mercado',
        parentId: null,
        icon: null,
        colorKey: 'cat-2',
        isArchived: false,
      },
    ],
    transactions: [
      tx('2026-09-10', 60_000),
      tx('2026-10-10', 90_000),
      tx('2026-11-10', 120_000),
      tx('2026-12-07', 20_000),
    ],
  })
  const rules = [{ id: 'r1', payDay: 5, baseCents: 300_000, perDayCents: 15_000 }].map((r) => ({
    ...r,
    startDate: noon('2026-01-01'),
    endDate: null,
  }))
  const event = (scheduleMonth: string, dateKey: string) => ({
    ruleId: 'r1',
    ruleName: 'Renda',
    scheduleMonth,
    dateKey,
    base: 300_000,
    additional: 150_000,
    presentialDays: 10,
    total: 450_000,
    transaction: null,
  })
  const calls: string[] = []
  const owned = <T>(userId: string, value: T, empty: T) => {
    calls.push(userId)
    return Promise.resolve(userId === USER ? value : empty)
  }
  const deps: PlanDeps = {
    budget: { repo, income: { listIncomeRules: async (c) => (c.userId === USER ? rules : []) } },
    income: {
      listIncomeRules: (c) => owned(c.userId, rules, []),
      projectIncome: async () =>
        ({
          events: [event('2026-12', '2026-12-07'), event('2027-01', '2027-01-05')],
        }) as never,
      getMeiProfile: (c) =>
        owned(c.userId, { dasAmountCents: 8_000, dasDueDay: 20, openedAt: null } as never, null),
      getMeiStatus: async () =>
        ({
          year: 2026,
          accumulated: 4_000_000,
          ceiling: 8_100_000,
          pct: 49.38,
          message: null,
        }) as never,
    },
    listSeries: (u) =>
      owned(
        u,
        [
          series({}),
          series({ id: 's2', name: 'Sinal', kind: 'SUBSCRIPTION', amount: -2_000 }),
          series({ id: 's3', name: 'Parcela', kind: 'LOAN_INSTALLMENT', amount: -50_000 }),
        ],
        [],
      ),
    listOutstanding: (u) => owned(u, [], []),
    listDebts: (u) =>
      owned(
        u,
        {
          debts: [debt('baixa', 0.02, 500_000), debt('alta', 0.12, 100_000)],
          totals: { totalOutstanding: 600_000, totalMonthlyInterestCost: 22_000, overdueAmount: 0 },
        },
        {
          debts: [],
          totals: { totalOutstanding: 0, totalMonthlyInterestCost: 0, overdueAmount: 0 },
        },
      ),
    listDebtInstallments: async (_u, id) =>
      id === 'alta'
        ? [installment('2026-12-15', 'PENDING', 30_000)]
        : [installment('2026-12-08', 'PAID', 40_000), installment('2027-01-08', 'PENDING', 40_000)],
    listGoals: (u) =>
      owned(u, [{ kind: 'RESERVE', status: 'ACTIVE', savedCents: 200_000 } as GoalView], []),
    listAccounts: (u) =>
      owned(u, [{ id: 'acc', name: 'Conta Exemplo', type: 'CHECKING', isArchived: false }], []),
    listCategories: (u) => owned(u, [], []),
    ...overrides,
  }
  return { deps, store, calls }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('getPlan', () => {
  it('compõe renda, DAS, fixas, parcelas, flex, sugestão e custo de vida', async () => {
    const { deps } = await setup()
    await upsertBudgetCycle(
      USER,
      { today: TODAY, flexCents: 100_000, cushionCents: 5_000 },
      deps.budget,
    )
    await upsertBudgetLine(
      USER,
      {
        today: TODAY,
        bucket: 'NON_MONTHLY',
        label: 'Seguro',
        plannedCents: 120_000,
        categoryId: null,
      },
      deps.budget,
    )
    const view = await getPlan(USER, { today: TODAY }, deps)

    expect(view.unavailable).toEqual([])
    expect(view.cycle).toMatchObject({ start: '2026-12-05', end: '2027-01-04' })
    expect(view.income).toMatchObject({ configured: true, totalCents: 450_000 })
    expect(view.income.events).toHaveLength(1)
    expect(view.das).toEqual({ amountCents: 8_000, dueDate: '2026-12-21' })
    expect(view.fixedCents).toBe(12_000)
    expect(view.series[0].accountName).toBe('Conta Exemplo')
    expect(view.debts.items.map((d) => d.id)).toEqual(['alta', 'baixa'])
    expect(view.debts.items.map((d) => d.cycleInstallmentCents)).toEqual([30_000, 40_000])
    // 450.000 - 12.000 - 70.000 - 8.000 - 10.000 - 100.000
    expect(view.allocation?.reserveCents).toBe(250_000)
    // Média de 60, 90 e 120 mil, abaixo da capacidade.
    expect(view.flex?.suggestion).toMatchObject({
      flexCents: 90_000,
      basis: 'HISTORY_AVERAGE',
      obligationsCents: 105_000,
    })
    // 12.000 + 70.000 + 8.000 + 10.000 + 90.000
    expect(view.livingCost.monthlyCents).toBe(190_000)
    expect(view.livingCost.monthsCovered).toBeCloseTo(200_000 / 190_000)
    expect(JSON.parse(JSON.stringify(view))).toEqual(view)
  })

  it('repassa os limites com os nomes das categorias', async () => {
    const { deps } = await setup()
    await upsertBudgetCycle(USER, { today: TODAY, flexCents: 100_000 }, deps.budget)
    await upsertBudgetLine(
      USER,
      {
        today: TODAY,
        bucket: 'FLEX',
        label: 'Feira',
        plannedCents: 30_000,
        categoryId: 'mercado',
      },
      deps.budget,
    )
    const view = await getPlan(USER, { today: TODAY }, deps)

    expect(view.flex?.limits).toMatchObject({ allocatedCents: 30_000, overAllocatedCents: 0 })
    expect(view.flex?.limits.items).toMatchObject([
      { label: 'Feira', categoryName: 'Mercado', spentCents: 20_000, remainingCents: 10_000 },
      { key: 'rest', categoryName: null, spentCents: 0, limitCents: 70_000 },
    ])
    expect(view.flex?.limits.restCategories).toEqual([])
  })

  it('o restante lista as categorias com nome', async () => {
    const { deps } = await setup()
    await upsertBudgetCycle(USER, { today: TODAY, flexCents: 100_000 }, deps.budget)
    const view = await getPlan(USER, { today: TODAY }, deps)

    expect(view.flex?.limits.restCategories).toEqual([
      { categoryId: 'mercado', name: 'Mercado', spentCents: 20_000 },
    ])
  })

  it('isola por usuário: outro userId não vê nada', async () => {
    const { deps, calls } = await setup()
    await upsertBudgetCycle(USER, { today: TODAY, flexCents: 100_000 }, deps.budget)
    const view = await getPlan('user-b', { today: TODAY }, deps)
    expect(calls.every((id) => id === 'user-b')).toBe(true)
    expect(view).toMatchObject({
      income: { configured: false, totalCents: 0 },
      allocation: null,
      das: null,
      mei: null,
      series: [],
      goals: [],
      accounts: [],
    })
    expect(view.debts.items).toEqual([])
    expect(view.flex).toMatchObject({ flexCents: 0, spentCents: 0, suggestion: null })
  })

  it('fonte que falha vira estado vazio e é declarada', async () => {
    const boom = () => Promise.reject(new Error('falhou'))
    const { deps } = await setup({ listDebts: boom, listGoals: boom, listSeries: boom })
    const view = await getPlan(USER, { today: TODAY }, deps)
    expect([...view.unavailable].sort()).toEqual(['DEBTS', 'GOALS', 'RECURRING'])
    expect(view.debts.items).toEqual([])
    expect(view.goals).toEqual([])
    expect(view.income.totalCents).toBe(450_000)
  })
})
