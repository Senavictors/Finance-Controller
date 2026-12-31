import { describe, expect, it } from 'vitest'
import { getFlex, type BudgetDeps, type BudgetLedgerRow } from '@/server/modules/budget'
import { createInMemoryBudgetRepository } from '@/server/modules/budget/infra/in-memory-budget-repository'
import { OTHER_USER, USER, day, makeLedgerEnv } from '@/server/modules/ledger/testing'
import { getTransportOverview } from './get-transport-overview'
import { markTransportPurpose } from './mark-purpose'
import type { MarkPurposeInput } from './mark-purpose'
import type { TransportDeps } from './ports'

const TODAY = '2026-10-20'

const category = (id: string, parentId: string | null = null) => ({
  userId: USER,
  id,
  key: id,
  name: `Categoria ${id}`,
  parentId,
  icon: null,
  colorKey: null,
  isArchived: false,
})
const CATEGORIES = [
  category('transporte'),
  category('app-taxi', 'transporte'),
  { ...category('arquivada', 'transporte'), isArchived: true },
  category('mercado'),
]

const incomeRule = {
  id: 'rule-1',
  payDay: 5,
  baseCents: 100_000,
  perDayCents: 1_000,
  weekdays: [1, 2, 3, 4, 5],
  extraDaysOff: [],
  attendanceOverrides: {},
  startDate: day('2026-01-01'),
  endDate: null,
}

function setup(rows: BudgetLedgerRow[] = []) {
  const env = makeLedgerEnv()
  const { repo, store } = createInMemoryBudgetRepository({
    categories: CATEGORIES.map((item) => ({ ...item })),
    transactions: rows.map((item) => ({ ...item, userId: USER })),
  })
  const income = { listIncomeRules: async () => [incomeRule] }
  const budget: BudgetDeps = { repo, income }
  const deps: TransportDeps = {
    budget,
    income,
    categories: { listCategories: async (userId) => (userId === USER ? CATEGORIES : []) },
    ledger: env.svc,
  }
  return { ...env, deps, budget, budgetRepo: repo, store }
}

const row = (
  id: string,
  amount: number,
  extra: Partial<BudgetLedgerRow> = {},
): BudgetLedgerRow => ({
  id,
  date: '2026-10-06',
  amount,
  categoryId: 'app-taxi',
  kind: 'EXPENSE',
  status: 'CLEARED',
  excludeFromBudget: false,
  refundOf: null,
  tags: [],
  ...extra,
})

const addLine = (
  env: ReturnType<typeof setup>,
  startDate: string,
  categoryId: string,
  plannedCents: number,
  bucket: 'FLEX' | 'FIXED' = 'FLEX',
) =>
  env.budgetRepo.createCycleWithLines(
    USER,
    {
      startDate,
      endDate: '2026-11-04',
      flexCents: 200_000,
      cushionCents: 0,
      expectedIncomeCents: null,
    },
    [{ bucket, categoryId, label: 'Linha', plannedCents }],
  )

describe('getTransportOverview', () => {
  it('o gasto é igual ao que o Flex mostra para a linha (RN-04)', async () => {
    const original = { kind: 'EXPENSE' as const, excludeFromBudget: false, amount: -3_000 }
    const env = setup([
      row('a', -3_000, { tags: ['trabalho'] }),
      row('b', -1_500, { categoryId: 'transporte' }),
      row('c', -700, { categoryId: 'arquivada' }),
      row('d', 1_000, {
        kind: 'INCOME',
        refundOf: { ...original, id: 'a', categoryId: 'app-taxi' },
      }),
      row('e', 250, { kind: 'ADJUSTMENT', tags: ['estorno'] }),
      row('f', -900, { categoryId: 'mercado' }),
      row('g', -400, { status: 'PLANNED' }),
    ])
    await addLine(env, '2026-10-05', 'transporte', 60_000)

    const overview = await getTransportOverview(USER, { today: TODAY }, env.deps)
    const flex = await getFlex(USER, { today: TODAY }, env.budget)
    const watch = flex.watch.find((item) => item.categoryId === 'transporte')
    expect(overview.spentCents).toBe(watch?.spentCents)
    expect(overview.spentCents).toBe(3_950)
    expect(overview.status).toBe(watch?.status)
    // O repositório em memória traz as tags do gasto original, como o join do Prisma.
    expect(overview.byPurpose.workCents).toBe(2_000)
  })

  it('gasto e teto são os do limite de Transporte (FC2-EX-38)', async () => {
    const env = setup([
      row('a', -3_000),
      row('b', -1_500, { categoryId: 'transporte' }),
      row('c', 250, { kind: 'ADJUSTMENT', tags: ['estorno'] }),
      row('d', -900, { categoryId: 'mercado' }),
    ])
    await addLine(env, '2026-10-05', 'transporte', 60_000)

    const overview = await getTransportOverview(USER, { today: TODAY }, env.deps)
    const flex = await getFlex(USER, { today: TODAY }, env.budget)
    const limit = flex.limits.items.find((item) => item.categoryId === 'transporte')
    expect(limit).toMatchObject({ limitCents: 60_000, spentCents: 4_250 })
    expect(overview.limitCents).toBe(limit?.limitCents)
    expect(overview.spentCents).toBe(limit?.spentCents)
    expect(overview.remainingCents).toBe(limit?.remainingCents)
    expect(overview.status).toBe(limit?.status)
  })

  it('ciclo virtual herda o teto', async () => {
    const env = setup()
    await addLine(env, '2026-09-05', 'transporte', 42_000)
    const overview = await getTransportOverview(USER, { today: TODAY }, env.deps)
    expect(overview.cycle).toMatchObject({ start: '2026-10-05', end: '2026-11-04' })
    expect(overview.limitCents).toBe(42_000)
    expect(env.store.cycles).toHaveLength(1)
  })

  it('não enxerga nada de outro usuário', async () => {
    const env = setup([row('a', -3_000)])
    const overview = await getTransportOverview(OTHER_USER, { today: TODAY }, env.deps)
    expect(overview).toMatchObject({ spentCents: 0, items: [], limitCents: null })
  })
})

describe('markTransportPurpose', () => {
  async function ledgerSetup() {
    const env = setup()
    const create = async (
      extra: {
        categoryId?: string
        tags?: string[]
        accountId?: string
        statementId?: string
      } = {},
    ) => {
      const { transaction } = await env.svc.createTransaction(env.ctx, {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 1_800,
        date: day('2026-10-06'),
        description: 'Corrida Exemplo',
        categoryId: 'app-taxi',
        ...extra,
      })
      return transaction.id
    }
    const mark = (items: MarkPurposeInput['items'], userId = USER) =>
      markTransportPurpose(userId, { items }, env.deps)
    const tags = (id: string) => env.repo.txns.get(id)!.tags
    const snapshot = () => structuredClone([...env.repo.txns.values()])
    return { ...env, create, mark, tags, snapshot }
  }

  it('grava em ordem de id, mantém as demais tags e devolve a anterior', async () => {
    const env = await ledgerSetup()
    const first = await env.create({ tags: ['credito', 'lazer'] })
    const second = await env.create({ tags: ['trabalho', 'pessoal', 'pix'] })
    const result = await env.mark([
      { id: second, purpose: 'WORK' },
      { id: first, purpose: 'WORK' },
    ])
    expect(result.changed).toEqual([
      { id: first, previous: 'PERSONAL' },
      { id: second, previous: null },
    ])
    expect(env.tags(first)).toEqual(['credito', 'trabalho'])
    expect(env.tags(second)).toEqual(['pix', 'trabalho'])
    expect(env.repo.txns.get(first)!.userLocked).toMatchObject({ tags: true })
  })

  it('não regrava o que já está; desfazer o lote devolve cada um', async () => {
    const env = await ledgerSetup()
    const first = await env.create({ tags: ['pessoal'] })
    const second = await env.create()
    const items = [
      { id: first, purpose: 'WORK' as const },
      { id: second, purpose: 'PERSONAL' as const },
    ]
    const { changed } = await env.mark(items)
    env.events.length = 0
    expect((await env.mark(items)).changed).toEqual([])
    expect(env.events).toEqual([])

    await env.mark(changed.map(({ id, previous }) => ({ id, purpose: previous })))
    expect(env.tags(first)).toEqual(['pessoal'])
    expect(env.tags(second)).toEqual([])
  })

  it('RECONCILED e compra no cartão: só as tags mudam', async () => {
    const env = await ledgerSetup()
    const reconciled = await env.create()
    await env.svc.changeTransactionStatus(env.ctx, reconciled, 'RECONCILED')
    const card = await env.create({
      accountId: 'acc-card',
      statementId: 'fatura-1',
      tags: ['credito'],
    })
    const before = env.snapshot()
    const balances = structuredClone([...env.repo.balances.values()])

    await env.mark([
      { id: reconciled, purpose: 'WORK' },
      { id: card, purpose: 'PERSONAL' },
    ])

    const stable = (list: typeof before) =>
      list.map((txn) => ({ ...txn, tags: null, userLocked: null, updatedAt: null }))
    expect(stable(env.snapshot())).toEqual(stable(before))
    expect(
      [...env.repo.balances.values()].map((b) => [b.balanceCleared, b.balancePending]),
    ).toEqual(balances.map((b) => [b.balanceCleared, b.balancePending]))
    expect(env.tags(reconciled)).toEqual(['trabalho'])
    expect(env.tags(card)).toEqual(['credito', 'pessoal'])
  })

  it('id inválido derruba o lote inteiro', async () => {
    const env = await ledgerSetup()
    const mine = await env.create()
    const market = await env.create({ categoryId: 'mercado' })
    const foreign = (
      await env.svc.createTransaction(
        { userId: OTHER_USER },
        {
          accountId: 'acc-other',
          kind: 'EXPENSE',
          amount: 100,
          date: day('2026-10-06'),
          description: 'Corrida Exemplo',
          categoryId: 'app-taxi',
        },
      )
    ).transaction.id
    const before = env.snapshot()
    const cases: Array<[string, string]> = [
      [foreign, 'TRANSPORT_TXN_NOT_FOUND'],
      ['zzz-inexistente', 'TRANSPORT_TXN_NOT_FOUND'],
      [market, 'TRANSPORT_NOT_TRANSPORT'],
      [mine, 'TRANSPORT_INVALID_INPUT'],
    ]
    for (const [other, code] of cases) {
      await expect(
        env.mark([
          { id: mine, purpose: 'WORK' },
          { id: other, purpose: 'WORK' },
        ]),
      ).rejects.toMatchObject({ code })
    }
    expect(env.snapshot()).toEqual(before)
  })

  it('aceita de 1 a 100 itens, com finalidade conhecida', async () => {
    const env = await ledgerSetup()
    const many = Array.from({ length: 101 }, (_, i) => ({ id: `id-${i}`, purpose: null }))
    for (const items of [
      [],
      many,
      [{ id: '', purpose: null }],
      [{ id: 'a', purpose: 'LAZER' as never }],
    ]) {
      await expect(env.mark(items)).rejects.toMatchObject({ code: 'TRANSPORT_INVALID_INPUT' })
    }
    const ids = []
    for (let i = 0; i < 100; i += 1) ids.push(await env.create())
    const result = await env.mark(ids.map((id) => ({ id, purpose: 'WORK' as const })))
    expect(result.changed).toHaveLength(100)
  })
})
