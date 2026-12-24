import { describe, expect, it } from 'vitest'
import { createInMemoryBudgetRepository } from '../infra/in-memory-budget-repository'
import { createInMemoryAvailableReader } from '../infra/in-memory-available-reader'
import { getAvailable } from './get-available'
import { getBudgetCycle } from './get-budget-cycle'
import { getFlex } from './get-flex'
import type { AvailableDeps, BudgetDeps } from './ports'
import { removeBudgetLine } from './remove-budget-line'
import { upsertBudgetCycle } from './upsert-budget-cycle'
import { upsertBudgetLine } from './upsert-budget-line'

// Mês calendário (sem regra de renda); dados fictícios.
const USER = 'user-a'
const BEFORE = '2026-10-10'
const NOW = '2026-12-10'

const category = (id: string) => ({
  userId: USER,
  id,
  name: id,
  parentId: null,
  icon: null,
  colorKey: null,
  isArchived: false,
})

async function setup() {
  const { repo, store } = createInMemoryBudgetRepository({
    categories: [category('mercado'), category('lazer')],
  })
  const deps: BudgetDeps = { repo, income: { listIncomeRules: async () => [] } }
  await upsertBudgetCycle(USER, { today: BEFORE, flexCents: 90_000, cushionCents: 4_000 }, deps)
  await upsertBudgetLine(
    USER,
    {
      today: BEFORE,
      bucket: 'FLEX',
      categoryId: 'mercado',
      label: 'Mercado',
      plannedCents: 30_000,
    },
    deps,
  )
  return { deps, store }
}

describe('herança do orçamento entre ciclos', () => {
  it('ciclo virtual mostra flex, colchão e linhas do anterior sem gravar', async () => {
    const { deps, store } = await setup()
    const view = await getBudgetCycle(USER, { today: NOW }, deps)
    expect(view).toMatchObject({
      isVirtual: true,
      inheritedFrom: '2026-10-01',
      flexCents: 90_000,
      cushionCents: 4_000,
      expectedIncomeCents: null,
    })
    expect(view.lines).toHaveLength(1)
    expect(view.lines[0].id).toMatch(/^inherited:/)
    expect(view.assumptions.map((a) => a.code)).toContain('CYCLE_INHERITED')
    const flex = await getFlex(USER, { today: NOW }, deps)
    expect(flex.watch).toEqual([expect.objectContaining({ limitCents: 30_000 })])
    expect(store.cycles).toHaveLength(1)
  })

  it('primeiro upsert do ciclo copia o anterior e o valor informado prevalece', async () => {
    const { deps, store } = await setup()
    const view = await upsertBudgetCycle(USER, { today: NOW, flexCents: 120_000 }, deps)
    expect(view).toMatchObject({ isVirtual: false, flexCents: 120_000, cushionCents: 4_000 })
    expect(view.lines.map((l) => l.categoryId)).toEqual(['mercado'])
    expect(store.cycles).toHaveLength(2)
    expect(store.lines).toHaveLength(2)
    expect(store.cycles[0].flexCents).toBe(90_000)
  })

  it('primeira linha nova do ciclo também copia e respeita a unicidade herdada', async () => {
    const { deps, store } = await setup()
    const line = {
      today: NOW,
      bucket: 'FLEX' as const,
      label: 'Outra',
      plannedCents: 1_000,
    }
    await expect(
      upsertBudgetLine(USER, { ...line, categoryId: 'mercado' }, deps),
    ).rejects.toMatchObject({ code: 'BUDGET_DUPLICATE_LINE' })
    expect(store.cycles).toHaveLength(1)
    await upsertBudgetLine(USER, { ...line, categoryId: 'lazer' }, deps)
    expect((await getBudgetCycle(USER, { today: NOW }, deps)).lines).toHaveLength(2)
  })

  it('editar ou remover linha herdada não altera o ciclo anterior', async () => {
    const { deps, store } = await setup()
    const [inherited] = (await getBudgetCycle(USER, { today: NOW }, deps)).lines
    await upsertBudgetLine(USER, { today: NOW, id: inherited.id, plannedCents: 45_000 }, deps)
    expect((await getBudgetCycle(USER, { today: NOW }, deps)).lines[0].plannedCents).toBe(45_000)
    expect((await getBudgetCycle(USER, { today: BEFORE }, deps)).lines[0].plannedCents).toBe(30_000)

    const second = await setup()
    const [line] = (await getBudgetCycle(USER, { today: NOW }, second.deps)).lines
    await removeBudgetLine(USER, line.id, second.deps, NOW)
    expect((await getBudgetCycle(USER, { today: NOW }, second.deps)).lines).toHaveLength(0)
    expect((await getBudgetCycle(USER, { today: BEFORE }, second.deps)).lines).toHaveLength(1)
    expect(store.cycles).toHaveLength(2)
  })

  it('Disponível e Flex usam o mesmo flex herdado, sem gravar ciclo', async () => {
    const { deps, store } = await setup()
    const available: AvailableDeps = {
      budget: deps,
      reader: createInMemoryAvailableReader({}).reader,
      listDebtObligations: async () => [],
    }
    const view = await getAvailable(USER, { today: NOW }, available)
    const flex = await getFlex(USER, { today: NOW }, deps)
    expect(view.budget).toMatchObject({ isVirtual: true, flexCents: flex.flexCents })
    expect(flex.flexCents).toBe(90_000)
    expect(store.cycles).toHaveLength(1)
  })

  it('não herda de outro usuário', async () => {
    const { deps } = await setup()
    expect(await getBudgetCycle('user-b', { today: NOW }, deps)).toMatchObject({
      inheritedFrom: null,
      flexCents: 0,
      lines: [],
    })
  })
})

describe('ocorrência de série fora do gasto flex', () => {
  it('pagamento de série e o estorno dele não contam; despesa avulsa conta', async () => {
    const { deps, store } = await setup()
    const expense = {
      userId: USER,
      id: 'avulsa',
      date: NOW,
      amount: -5_000,
      categoryId: 'mercado',
      kind: 'EXPENSE' as const,
      status: 'CLEARED' as const,
      excludeFromBudget: false,
      refundOf: null,
    }
    store.transactions.push(
      expense,
      { ...expense, id: 'conta', amount: -10_000, seriesId: 'serie' },
      {
        ...expense,
        id: 'estorno',
        amount: 2_000,
        kind: 'INCOME',
        refundOf: { kind: 'EXPENSE', excludeFromBudget: false },
        refundOfSeriesId: 'serie',
      },
    )
    expect((await getFlex(USER, { today: NOW }, deps)).spentCents).toBe(5_000)
  })
})
