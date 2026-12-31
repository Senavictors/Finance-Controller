import { describe, expect, it } from 'vitest'
import { calendarDayInZone } from '../domain/cycle'
import type { BudgetLedgerRow } from '../domain/ledger-rows'
import { createInMemoryAvailableReader } from '../infra/in-memory-available-reader'
import { createInMemoryBudgetRepository } from '../infra/in-memory-budget-repository'
import { getAvailable } from './get-available'
import { getFlex } from './get-flex'
import type { AvailableDeps, BudgetCategory, BudgetDeps } from './ports'
import { upsertBudgetCycle } from './upsert-budget-cycle'
import { upsertBudgetLine } from './upsert-budget-line'

// Dados fictícios. Pagamento no dia 5: ciclo de 05/10/2026 a 04/11/2026.
const USER = 'user-a'
const TODAY = '2026-10-20'

const category = (id: string, name: string, parentId: string | null = null) =>
  ({
    userId: USER,
    id,
    key: id,
    name,
    parentId,
    icon: null,
    colorKey: null,
    isArchived: false,
  }) satisfies BudgetCategory & { userId: string }

const CATEGORIES = [
  category('transporte', 'Transporte'),
  category('app-taxi', 'Aplicativo e táxi', 'transporte'),
  category('alimentacao-fora', 'Comida fora'),
  category('restaurantes', 'Restaurantes', 'alimentacao-fora'),
  category('lazer', 'Lazer'),
  category('mercado', 'Mercado'),
]

type Row = BudgetLedgerRow & {
  userId: string
  seriesId?: string | null
  isCardInstallment?: boolean
}

const row = (
  id: string,
  categoryId: string | null,
  cents: number,
  extra: Partial<Row> = {},
): Row => ({
  userId: USER,
  id,
  date: '2026-10-10',
  amount: -cents,
  categoryId,
  kind: 'EXPENSE',
  status: 'CLEARED',
  excludeFromBudget: false,
  refundOf: null,
  ...extra,
})

const REFERENCE = [
  row('a', 'transporte', 35_500),
  row('b', 'restaurantes', 38_000),
  row('c', 'alimentacao-fora', 32_000),
  row('d', 'mercado', 70_000),
]

function setup(rows: Row[] = REFERENCE, balanceCents = 1_000_000) {
  const { repo, store } = createInMemoryBudgetRepository({
    categories: CATEGORIES.map((item) => ({ ...item })),
    transactions: rows.map((item) => ({ ...item })),
  })
  const budget: BudgetDeps = {
    repo,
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
  }
  const { reader } = createInMemoryAvailableReader({
    accounts: [
      {
        userId: USER,
        id: 'cc',
        overdraftLimitCents: 0,
        balanceClearedCents: balanceCents,
        balancePendingCents: 0,
      },
    ],
  })
  const available: AvailableDeps = { budget, reader, listDebtObligations: async () => [] }
  return { budget, available, repo, store }
}

async function configure(deps: BudgetDeps, today = TODAY) {
  await upsertBudgetCycle(USER, { today, flexCents: 300_000 }, deps)
  for (const [categoryId, label, plannedCents] of [
    ['transporte', 'Transporte', 60_000],
    ['alimentacao-fora', 'Comida fora', 90_000],
    ['restaurantes', 'Restaurantes', 40_000],
  ] as const) {
    await upsertBudgetLine(USER, { today, bucket: 'FLEX', categoryId, label, plannedCents }, deps)
  }
}

const byCategory = <T extends { categoryId: string | null }>(items: T[], id: string | null) =>
  items.find((item) => item.categoryId === id)!

const summary = (items: Array<{ label: string; spentCents: number; remainingCents: number }>) =>
  items.map((item) => [item.label, item.spentCents, item.remainingCents])

const REFERENCE_SUMMARY = [
  ['Transporte', 35_500, 24_500],
  ['Comida fora', 70_000, 20_000],
  ['Restaurantes', 38_000, 2_000],
  ['Lazer e outros', 70_000, 80_000],
]

describe('getFlex com limites', () => {
  it('devolve o exemplo de referência sem mudar gasto, ritmo nem watch', async () => {
    const { budget } = setup()
    await configure(budget)
    const view = await getFlex(USER, { today: TODAY }, budget)

    expect(summary(view.limits.items)).toEqual(REFERENCE_SUMMARY)
    expect(view.spentCents).toBe(175_500)
    expect(view.remainingCents).toBe(124_500)
    expect(view.pace).toBe((175_500 * 31) / (300_000 * 16))
    expect(view.watch).toEqual([
      {
        categoryId: 'transporte',
        spentCents: 35_500,
        limitCents: 60_000,
        pct: (35_500 * 100) / 60_000,
        status: 'OK',
      },
      {
        categoryId: 'alimentacao-fora',
        spentCents: 70_000,
        limitCents: 90_000,
        pct: (70_000 * 100) / 90_000,
        status: 'OK',
      },
      {
        categoryId: 'restaurantes',
        spentCents: 38_000,
        limitCents: 40_000,
        pct: 95,
        status: 'WARN',
      },
    ])
    expect(JSON.parse(JSON.stringify(view.limits))).toEqual(view.limits)
  })

  it('a chave da categoria lazer muda o nome do restante', async () => {
    const { budget } = setup()
    await configure(budget)
    await upsertBudgetLine(
      USER,
      {
        today: TODAY,
        bucket: 'FLEX',
        categoryId: 'lazer',
        label: 'Lazer',
        plannedCents: 10_000,
      },
      budget,
    )
    const view = await getFlex(USER, { today: TODAY }, budget)
    expect(view.limits.items.at(-1)).toMatchObject({ key: 'rest', label: 'Outros gastos' })
  })

  it('ciclo virtual usa as linhas herdadas, com o id inherited: em lineId', async () => {
    const { budget, store } = setup()
    await configure(budget, '2026-09-10')
    const view = await getFlex(USER, { today: TODAY }, budget)

    expect(view.isVirtual).toBe(true)
    expect(summary(view.limits.items)).toEqual(REFERENCE_SUMMARY)
    const [first, , sub] = view.limits.items
    expect(first.lineId).toMatch(/^inherited:/)
    expect(first.key).toBe(`line:${first.lineId}`)
    expect(sub.parentKey).toBe(view.limits.items[1].key)
    expect(store.cycles).toHaveLength(1)
  })

  it('sem ciclo nem herança não há limite algum', async () => {
    const { budget } = setup()
    const view = await getFlex(USER, { today: TODAY }, budget)
    expect(view.limits).toEqual({
      items: [],
      allocatedCents: 0,
      overAllocatedCents: 0,
      restCategories: [],
    })
  })

  it('categoria apagada, série, previsto e parcela de outro ciclo', async () => {
    const { budget } = setup([
      row('apagada', 'nao-existe', 1_000),
      row('serie', 'transporte', 2_000, { seriesId: 's1' }),
      row('previsto', 'transporte', 3_000, { status: 'PLANNED' }),
      row('parcela-1', 'transporte', 4_000, { date: '2026-10-08' }),
      row('parcela-2', 'transporte', 4_000, {
        date: '2026-11-08',
        status: 'PLANNED',
        isCardInstallment: true,
      }),
      row('passado', 'transporte', 9_000, { date: '2026-10-04' }),
    ])
    await configure(budget)
    const view = await getFlex(USER, { today: TODAY }, budget)
    expect(byCategory(view.limits.items, 'transporte').spentCents).toBe(4_000)
    expect(view.limits.items.at(-1)!.spentCents).toBe(1_000)
    expect(view.limits.restCategories).toEqual([{ categoryId: null, spentCents: 1_000 }])
  })

  it('reembolso dividido abate cada limite pela sua parte', async () => {
    const expense = (categoryId: string) => ({
      kind: 'EXPENSE' as const,
      excludeFromBudget: false,
      categoryId,
    })
    const { budget } = setup([
      ...REFERENCE,
      row('reembolso', null, -5_000, {
        kind: 'INCOME',
        allocations: [
          { expenseId: 'a', amountCents: 2_000, expense: expense('transporte') },
          { expenseId: 'b', amountCents: 3_000, expense: expense('restaurantes') },
        ],
      }),
    ])
    await configure(budget)
    const view = await getFlex(USER, { today: TODAY }, budget)
    expect(summary(view.limits.items)).toEqual([
      ['Transporte', 33_500, 26_500],
      ['Comida fora', 67_000, 23_000],
      ['Restaurantes', 35_000, 5_000],
      ['Lazer e outros', 70_000, 80_000],
    ])
  })

  it('trocar lazer por transporte muda os dois limites em sentidos opostos', async () => {
    const { budget, store } = setup([...REFERENCE, row('troca', 'lazer', 3_000)])
    await configure(budget)
    const before = (await getFlex(USER, { today: TODAY }, budget)).limits.items
    store.transactions.find((item) => item.id === 'troca')!.categoryId = 'transporte'
    const after = (await getFlex(USER, { today: TODAY }, budget)).limits.items

    const delta = after.map((item, index) => item.spentCents - before[index].spentCents)
    expect(delta).toEqual([3_000, 0, 0, -3_000])
  })

  it('às 21h30 do último dia em São Paulo o ciclo ainda é o anterior', async () => {
    const { budget } = setup([row('x', 'transporte', 1_500, { date: '2026-10-04' })])
    await configure(budget, '2026-09-10')
    const today = calendarDayInZone(new Date('2026-10-05T00:30:00.000Z'))
    expect(today).toBe('2026-10-04')
    const view = await getFlex(USER, { today }, budget)
    expect(view.cycle.end).toBe('2026-10-04')
    expect(byCategory(view.limits.items, 'transporte').spentCents).toBe(1_500)
  })
})

describe('getAvailable com limites', () => {
  it('repassa os limites; sem falta quando o livre é o do Flex', async () => {
    const { budget, available } = setup()
    await configure(budget)
    const view = await getAvailable(USER, { today: TODAY }, available)

    expect(view.freeCents).toBe(124_500)
    expect(view.limitedBy).toBe('flex')
    expect(view.pace).toBe((175_500 * 31) / (300_000 * 16))
    expect(view.budget.spentFlexCents).toBe(175_500)
    expect(summary(view.limits.items)).toEqual(REFERENCE_SUMMARY)
    expect(view.limits).toMatchObject({ allocatedCents: 150_000, uncoveredCents: 0 })
  })

  it('com o livre limitado pelo caixa em 90.000, faltam 34.500', async () => {
    const { budget, available } = setup(REFERENCE, 90_000)
    await configure(budget)
    const view = await getAvailable(USER, { today: TODAY }, available)

    expect(view).toMatchObject({ freeCents: 90_000, limitedBy: 'caixa' })
    expect(view.limits.uncoveredCents).toBe(34_500)
    expect(summary(view.limits.items)).toEqual(REFERENCE_SUMMARY)
  })

  it('não faz leitura além das que o Flex já faz', async () => {
    const { budget, available, repo } = setup()
    await configure(budget)
    const reads: string[] = []
    for (const name of ['listExpenseCategories', 'listCycleTransactions'] as const) {
      const original = repo[name].bind(repo) as (...args: unknown[]) => Promise<never>
      repo[name] = (...args: unknown[]) => {
        reads.push(name)
        return original(...args)
      }
    }
    await getAvailable(USER, { today: TODAY }, available)
    expect(reads.sort()).toEqual(['listCycleTransactions', 'listExpenseCategories'])
  })
})
