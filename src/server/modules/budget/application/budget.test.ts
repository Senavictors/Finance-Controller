import { describe, expect, it } from 'vitest'
import type { BudgetLedgerRow } from '../domain/ledger-rows'
import { createInMemoryBudgetRepository } from '../infra/in-memory-budget-repository'
import { getBudgetCycle } from './get-budget-cycle'
import { getFlex } from './get-flex'
import type { BudgetCategory, BudgetDeps, IncomeRulesReader } from './ports'
import { removeBudgetLine } from './remove-budget-line'
import { upsertBudgetCycle } from './upsert-budget-cycle'
import { upsertBudgetLine } from './upsert-budget-line'

const USER = 'user-a'
const OTHER = 'user-b'
const TODAY = '2026-10-10'

const category = (userId: string, id: string, extra: Partial<BudgetCategory> = {}) => ({
  userId,
  id,
  name: `Categoria ${id}`,
  parentId: null,
  icon: null,
  colorKey: null,
  isArchived: false,
  ...extra,
})

let sequence = 0
const row = (
  userId: string,
  overrides: Partial<BudgetLedgerRow> = {},
): BudgetLedgerRow & { userId: string } => ({
  userId,
  id: `t${++sequence}`,
  date: '2026-10-06',
  amount: -1_000,
  categoryId: 'mercado',
  kind: 'EXPENSE',
  status: 'CLEARED',
  excludeFromBudget: false,
  refundOf: null,
  ...overrides,
})

const rule = (
  payDay: number,
  baseCents = 100_000,
  endDate: Date | null = null,
  startDate = new Date('2026-01-01T12:00:00.000Z'),
) => ({
  id: `rule-${payDay}`,
  payDay,
  baseCents,
  startDate,
  endDate,
})

function setup(
  options: {
    rules?: Awaited<ReturnType<IncomeRulesReader['listIncomeRules']>>
    transactions?: Array<BudgetLedgerRow & { userId: string }>
  } = {},
) {
  const { repo, store } = createInMemoryBudgetRepository({
    categories: [
      category(USER, 'mercado'),
      category(USER, 'aluguel'),
      category(USER, 'seguro'),
      category(USER, 'antiga', { isArchived: true }),
      category(OTHER, 'alheia'),
    ],
    transactions: options.transactions ?? [],
  })
  const deps: BudgetDeps = {
    repo,
    income: { listIncomeRules: async () => options.rules ?? [rule(5)] },
  }
  return { deps, store }
}

const addLine = (
  deps: BudgetDeps,
  categoryId: string | null,
  bucket: 'FIXED' | 'NON_MONTHLY' | 'FLEX',
  plannedCents: number,
  userId = USER,
) =>
  upsertBudgetLine(userId, { today: TODAY, bucket, categoryId, label: 'Linha', plannedCents }, deps)

describe('getBudgetCycle / upsertBudgetCycle', () => {
  it('sem ciclo gravado devolve um virtual, sem gravar nada', async () => {
    const { deps, store } = setup()
    store.settings.set(USER, { cycleMode: 'INCOME_CYCLE', cushionCents: 5_000 })
    const view = await getBudgetCycle(USER, { today: TODAY }, deps)
    expect(view).toMatchObject({
      id: null,
      isVirtual: true,
      mode: 'INCOME_CYCLE',
      flexCents: 0,
      cushionCents: 5_000,
      lines: [],
      cycle: { start: '2026-10-05', end: '2026-11-04', dayIndex: 6 },
    })
    expect(view.assumptions.map((a) => a.code)).toEqual(['CYCLE_NOT_CONFIGURED'])
    expect(store.cycles).toHaveLength(0)
  })

  it('cria, atualiza preservando campos omitidos e isola por usuário', async () => {
    const { deps, store } = setup()
    store.settings.set(USER, { cycleMode: 'INCOME_CYCLE', cushionCents: 5_000 })
    await upsertBudgetCycle(USER, { today: TODAY, flexCents: 90_000 }, deps)
    const view = await upsertBudgetCycle(USER, { today: TODAY, expectedIncomeCents: 600_000 }, deps)
    expect(view).toMatchObject({
      isVirtual: false,
      flexCents: 90_000,
      cushionCents: 5_000,
      expectedIncomeCents: 600_000,
    })
    expect(store.cycles).toHaveLength(1)
    expect((await getBudgetCycle(OTHER, { today: TODAY }, deps)).isVirtual).toBe(true)
  })

  it('rejeita valor negativo ou fracionado', async () => {
    const { deps, store } = setup()
    for (const flexCents of [-1, 1.5, 3_000_000_000]) {
      await expect(
        upsertBudgetCycle(USER, { today: TODAY, flexCents }, deps),
      ).rejects.toMatchObject({ code: 'BUDGET_INVALID_INPUT' })
    }
    expect(store.cycles).toHaveLength(0)
  })

  it('sem regra de renda cai para o mês calendário e explica', async () => {
    const { deps } = setup({ rules: [] })
    const view = await getBudgetCycle(USER, { today: TODAY }, deps)
    expect(view.mode).toBe('CALENDAR_MONTH')
    expect(view.cycle).toMatchObject({ start: '2026-10-01', end: '2026-10-31' })
    expect(view.assumptions.map((a) => a.code)).toContain('NO_INCOME_RULE_CALENDAR_FALLBACK')
  })

  it('usa a regra vigente de maior base', async () => {
    const { deps } = setup({
      rules: [rule(1, 50_000), rule(8, 200_000), rule(20, 900_000, new Date('2026-01-01'))],
    })
    const view = await getBudgetCycle(USER, { today: TODAY }, deps)
    expect(view.cycle.start).toBe('2026-10-08')
  })

  it('regra futura não desloca o ciclo enquanto houver outra em vigor', async () => {
    const future = rule(20, 900_000, null, new Date('2026-11-01T12:00:00.000Z'))
    const { deps } = setup({ rules: [rule(8), future] })
    expect((await getBudgetCycle(USER, { today: TODAY }, deps)).cycle.start).toBe('2026-10-08')
    const only = setup({ rules: [future] })
    expect((await getBudgetCycle(USER, { today: TODAY }, only.deps)).cycle.start).toBe('2026-09-20')
  })

  it('mês calendário configurado não consulta a renda', async () => {
    const { deps, store } = setup()
    store.settings.set(USER, { cycleMode: 'CALENDAR_MONTH', cushionCents: 0 })
    const view = await getBudgetCycle(USER, { today: TODAY }, deps)
    expect(view.cycle.start).toBe('2026-10-01')
    expect(view.assumptions.map((a) => a.code)).toEqual(['CYCLE_NOT_CONFIGURED'])
  })
})

describe('linhas do orçamento', () => {
  it('cria o ciclo junto com a primeira linha e calcula a provisão anual', async () => {
    const { deps, store } = setup()
    const line = await addLine(deps, 'seguro', 'NON_MONTHLY', 100_001)
    expect(line.cyclePlannedCents).toBe(8_334)
    expect(store.cycles).toHaveLength(1)
    await addLine(deps, 'aluguel', 'FIXED', 150_000)
    await addLine(deps, 'mercado', 'FLEX', 20_000)
    const view = await getBudgetCycle(USER, { today: TODAY }, deps)
    expect(view.totals).toEqual({
      fixedCents: 150_000,
      nonMonthlyProvisionCents: 8_334,
      flexPlannedCents: 20_000,
    })
  })

  it('edita parcialmente sem perder os demais campos', async () => {
    const { deps } = setup()
    const line = await addLine(deps, 'mercado', 'FLEX', 20_000)
    const updated = await upsertBudgetLine(
      USER,
      { today: TODAY, id: line.id, plannedCents: 30_000 },
      deps,
    )
    expect(updated).toMatchObject({ categoryId: 'mercado', label: 'Linha', plannedCents: 30_000 })
    const moved = await upsertBudgetLine(
      USER,
      { today: TODAY, id: line.id, categoryId: 'aluguel', bucket: 'FIXED' },
      deps,
    )
    expect(moved).toMatchObject({ categoryId: 'aluguel', bucket: 'FIXED' })
    const detached = await upsertBudgetLine(
      USER,
      { today: TODAY, id: line.id, categoryId: null },
      deps,
    )
    expect(detached.categoryId).toBeNull()
  })

  it('uma linha por categoria no ciclo', async () => {
    const { deps } = setup()
    await addLine(deps, 'mercado', 'FLEX', 20_000)
    await expect(addLine(deps, 'mercado', 'FIXED', 1)).rejects.toMatchObject({
      code: 'BUDGET_DUPLICATE_LINE',
    })
    const other = await addLine(deps, 'aluguel', 'FIXED', 1)
    await expect(
      upsertBudgetLine(USER, { today: TODAY, id: other.id, categoryId: 'mercado' }, deps),
    ).rejects.toMatchObject({ code: 'BUDGET_DUPLICATE_LINE' })
  })

  it('não aceita categoria de outro usuário nem cria o ciclo por entrada inválida', async () => {
    const { deps, store } = setup()
    await expect(addLine(deps, 'alheia', 'FLEX', 1)).rejects.toMatchObject({
      code: 'BUDGET_CATEGORY_NOT_FOUND',
    })
    await expect(
      upsertBudgetLine(USER, { today: TODAY, bucket: 'FLEX', label: ' ' }, deps),
    ).rejects.toMatchObject({ code: 'BUDGET_INVALID_INPUT' })
    expect(store.cycles).toHaveLength(0)
  })

  it('linha de outro usuário é "não encontrada" para editar e remover', async () => {
    const { deps, store } = setup()
    const line = await addLine(deps, null, 'FIXED', 1_000)
    await expect(
      upsertBudgetLine(OTHER, { today: TODAY, id: line.id, plannedCents: 1 }, deps),
    ).rejects.toMatchObject({ code: 'BUDGET_LINE_NOT_FOUND' })
    await expect(removeBudgetLine(OTHER, line.id, deps)).rejects.toMatchObject({
      code: 'BUDGET_LINE_NOT_FOUND',
    })
    expect(store.lines).toHaveLength(1)
    await removeBudgetLine(USER, line.id, deps)
    expect(store.lines).toHaveLength(0)
  })
})

describe('getFlex', () => {
  const transactions = [
    row(USER, { amount: -20_000 }),
    row(USER, { amount: -150_000, categoryId: 'aluguel' }),
    row(USER, { amount: -9_000, categoryId: 'seguro' }),
    row(USER, { amount: -500, categoryId: null }),
    row(USER, { amount: -300, categoryId: 'apagada' }),
    row(USER, { amount: -200, categoryId: 'antiga' }),
    row(USER, {
      amount: 3_000,
      kind: 'INCOME',
      refundOf: { kind: 'EXPENSE', excludeFromBudget: false, categoryId: 'mercado' },
    }),
    row(USER, { amount: -77_000, status: 'PLANNED' }),
    row(USER, { amount: -77_000, date: '2026-10-04' }),
    row(USER, { amount: -77_000, kind: 'CARD_PAYMENT' }),
    row(OTHER, { amount: -77_000 }),
  ]

  it('tira FIXED e NON_MONTHLY do flex e isola por usuário', async () => {
    const { deps } = setup({ transactions })
    await upsertBudgetCycle(USER, { today: TODAY, flexCents: 90_000, cushionCents: 100 }, deps)
    await addLine(deps, 'aluguel', 'FIXED', 150_000)
    await addLine(deps, 'seguro', 'NON_MONTHLY', 120_000)
    await addLine(deps, 'mercado', 'FLEX', 20_000)

    const view = await getFlex(USER, { today: TODAY }, deps)
    expect(view).toMatchObject({
      flexCents: 90_000,
      spentCents: 18_000,
      remainingCents: 72_000,
      cushionCents: 100,
      fixedPlannedCents: 150_000,
      nonMonthlyProvisionCents: 10_000,
      isVirtual: false,
    })
    expect(view.byCategory.map((c) => [c.categoryId, c.spentCents])).toEqual([
      ['mercado', 17_000],
      [null, 800],
      ['antiga', 200],
    ])
    expect(view.watch).toEqual([
      { categoryId: 'mercado', spentCents: 17_000, limitCents: 20_000, pct: 85, status: 'WARN' },
    ])
    expect(view.categories.map((c) => [c.id, c.bucket])).toEqual([
      ['mercado', 'FLEX'],
      ['aluguel', 'FIXED'],
      ['seguro', 'NON_MONTHLY'],
      ['antiga', 'FLEX'],
    ])
  })

  describe('estorno importado (sem refundOf)', () => {
    const buy = () => row(USER, { amount: -5_000, description: 'sintetico-compra' })
    const credit = (overrides: Partial<BudgetLedgerRow> = {}) =>
      row(USER, {
        amount: 5_000,
        kind: 'ADJUSTMENT',
        tags: ['estorno'],
        description: 'sintetico-estorno',
        accountType: 'CREDIT_CARD',
        ...overrides,
      })

    async function spent(rows: Array<BudgetLedgerRow & { userId: string }>) {
      const { deps } = setup({ transactions: rows })
      await upsertBudgetCycle(USER, { today: TODAY, flexCents: 90_000 }, deps)
      await addLine(deps, 'mercado', 'FLEX', 20_000)
      const view = await getFlex(USER, { today: TODAY }, deps)
      return {
        total: view.spentCents,
        line: view.watch[0]!.spentCents,
        category: view.byCategory.find((c) => c.categoryId === 'mercado')?.spentCents ?? 0,
      }
    }

    const nothing = { total: 0, line: 0, category: 0 }
    const full = { total: 5_000, line: 5_000, category: 5_000 }

    it('abate a compra no total, na linha e na categoria', async () => {
      expect(await spent([buy(), credit()])).toEqual(nothing)
      expect(await spent([buy(), credit({ accountType: 'CHECKING' })])).toEqual(nothing)
    })

    it('ajuste de conferência sem a tag não altera o gasto', async () => {
      expect(await spent([buy(), credit({ tags: [] })])).toEqual(full)
    })

    it('pagamento de fatura creditado no cartão não abate', async () => {
      expect(await spent([buy(), credit({ description: 'Pagamento recebido' })])).toEqual(full)
    })

    it('respeita excludeFromBudget', async () => {
      expect(await spent([buy(), credit({ excludeFromBudget: true })])).toEqual(full)
    })

    it('estorno vinculado (refundOf) abate uma vez só', async () => {
      const linked = row(USER, {
        amount: 2_000,
        kind: 'INCOME',
        refundOf: { kind: 'EXPENSE', excludeFromBudget: false, categoryId: 'mercado' },
      })
      expect(await spent([buy(), linked])).toEqual({ total: 3_000, line: 3_000, category: 3_000 })
    })
  })

  it('ciclo virtual: flex zero, mas o gasto aparece', async () => {
    const { deps } = setup({ transactions: [row(USER)] })
    const view = await getFlex(USER, { today: TODAY }, deps)
    expect(view).toMatchObject({ flexCents: 0, spentCents: 1_000, pace: null, isVirtual: true })
  })

  it('trocar o modo do ciclo muda a janela sem perder lançamentos', async () => {
    const { deps, store } = setup({ transactions: [row(USER, { date: '2026-10-02' })] })
    expect((await getFlex(USER, { today: TODAY }, deps)).spentCents).toBe(0)
    store.settings.set(USER, { cycleMode: 'CALENDAR_MONTH', cushionCents: 0 })
    expect((await getFlex(USER, { today: TODAY }, deps)).spentCents).toBe(1_000)
  })
})
