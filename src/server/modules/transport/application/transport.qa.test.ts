/** QA da FC2-EX-37: casos da seção 8 sem cobertura e invariantes (dados sintéticos). */
import { describe, expect, it } from 'vitest'

import { getFlex, type BudgetDeps, type BudgetLedgerRow } from '@/server/modules/budget'
import { toFlexTxs } from '@/server/modules/budget/domain/ledger-rows'
import { createInMemoryBudgetRepository } from '@/server/modules/budget/infra/in-memory-budget-repository'
import { USER, day, makeLedgerEnv } from '@/server/modules/ledger/testing'

import { computeTransportOverview, type TransportOverviewInput } from '../domain/overview'
import { withPurpose } from '../domain/purpose'
import { getTransportOverview } from './get-transport-overview'
import { markTransportPurpose } from './mark-purpose'
import type { TransportDeps } from './ports'

const TODAY = '2026-10-20'

const category = (id: string, parentId: string | null = null) => ({
  userId: USER,
  id,
  key: id,
  name: `sintetico-${id}`,
  parentId,
  icon: null,
  colorKey: null,
  isArchived: false,
})
const CATEGORIES = [
  category('transporte'),
  category('app-taxi', 'transporte'),
  category('ipva-licenciamento', 'transporte'),
  category('mercado'),
]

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

const original = (id: string, amount: number, categoryId = 'app-taxi', tags: string[] = []) => ({
  id,
  kind: 'EXPENSE' as const,
  excludeFromBudget: false,
  categoryId,
  amount,
  tags,
})

const part = (expenseId: string, amountCents: number, categoryId: string, tags: string[] = []) => ({
  expenseId,
  amountCents,
  expense: { kind: 'EXPENSE' as const, excludeFromBudget: false, categoryId, tags },
})

const rule = {
  perDayCents: 1_000,
  weekdays: [1, 2, 3, 4, 5],
  extraDaysOff: [],
  attendanceOverrides: {},
  startDate: '2026-01-01',
  endDate: null,
}

const input = (rows: BudgetLedgerRow[]): TransportOverviewInput => ({
  today: TODAY,
  cycle: { start: '2026-10-05', end: '2026-11-04', dayIndex: 16, daysInCycle: 31 },
  categories: CATEGORIES,
  lines: [
    { bucket: 'FLEX', categoryId: 'transporte', plannedCents: 60_000, cyclePlannedCents: 60_000 },
  ],
  rows,
  incomeRules: [rule],
})

describe('RN-04: igualdade com o Flex num ciclo misturado', () => {
  it('IPVA em outro balde, reembolso dividido, sobra, ciclo anterior e excluído', async () => {
    const rows = [
      row('a', -3_000, { tags: ['trabalho'] }),
      row('b', -9_000, { categoryId: 'ipva-licenciamento' }),
      row('c', -500, { excludeFromBudget: true }),
      row('m', -5_000, { categoryId: 'mercado' }),
      row('d', 5_000, {
        kind: 'INCOME',
        categoryId: null,
        tags: ['estorno', 'pix'],
        allocations: [part('a', 1_000, 'app-taxi'), part('m', 3_000, 'mercado')],
      }),
      row('e', 700, {
        kind: 'ADJUSTMENT',
        refundOf: original('anterior', -2_000, 'app-taxi', ['pessoal']),
        tags: ['estorno'],
      }),
      row('f', 4_000, {
        kind: 'ADJUSTMENT',
        refundOf: original('b', -9_000, 'ipva-licenciamento'),
        tags: ['estorno'],
      }),
    ]
    const { repo } = createInMemoryBudgetRepository({
      categories: CATEGORIES.map((item) => ({ ...item })),
      transactions: rows.map((item) => ({ ...item, userId: USER })),
    })
    await repo.createCycleWithLines(
      USER,
      {
        startDate: '2026-10-05',
        endDate: '2026-11-04',
        flexCents: 200_000,
        cushionCents: 0,
        expectedIncomeCents: null,
      },
      [
        { bucket: 'FLEX', categoryId: 'transporte', label: 'Linha', plannedCents: 60_000 },
        { bucket: 'NON_MONTHLY', categoryId: 'ipva-licenciamento', label: 'IPVA', plannedCents: 1 },
      ],
    )
    const incomeRule = {
      ...rule,
      id: 'rule-1',
      payDay: 5,
      baseCents: 100_000,
      startDate: day('2026-01-01'),
    }
    const income = { listIncomeRules: async () => [incomeRule] }
    const budget: BudgetDeps = { repo, income }
    const deps: TransportDeps = {
      budget,
      income,
      categories: { listCategories: async () => CATEGORIES },
      ledger: makeLedgerEnv().svc,
    }

    const overview = await getTransportOverview(USER, { today: TODAY }, deps)
    const flex = await getFlex(USER, { today: TODAY }, budget)

    expect(overview.spentCents).toBe(
      flex.watch.find((item) => item.categoryId === 'transporte')?.spentCents,
    )
    expect(overview.spentCents).toBe(1_300)
    const { workCents, personalCents, unmarkedCents } = overview.byPurpose
    expect(workCents + personalCents + unmarkedCents).toBe(overview.spentCents)
  })
})

describe('CA-06: trabalho + pessoal + a marcar = total', () => {
  it('em 500 combinações pseudoaleatórias de gastos e devoluções', () => {
    let seed = 7
    const next = (limit: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % limit
    }
    const pick = <T>(list: readonly T[]) => list[next(list.length)]!
    const categories = ['transporte', 'app-taxi', 'mercado', 'ipva-licenciamento']
    const tagSets = [[], ['trabalho'], ['pessoal'], ['lazer'], ['trabalho', 'pessoal']]
    const dates = ['2026-10-05', '2026-10-19', TODAY, '2026-10-21']

    for (let run = 0; run < 500; run += 1) {
      const expenses = Array.from({ length: 1 + next(4) }, (_, index) =>
        row(`g${index}`, -(1 + next(5_000)), {
          date: pick(dates),
          categoryId: pick(categories),
          tags: pick(tagSets),
        }),
      )
      const refunds = Array.from({ length: next(4) }, (_, index) => {
        const target = pick([...expenses, row('fora', -3_000, { tags: pick(tagSets) })])
        const extra = { date: pick(dates), categoryId: pick(categories) }
        const tags = ['estorno', ...pick(tagSets)]
        const cents = 1 + next(8_000)
        const form = next(3)
        if (form === 0) {
          return row(`r${index}`, cents, { ...extra, kind: 'ADJUSTMENT', tags })
        }
        if (form === 1) {
          return row(`r${index}`, cents, {
            ...extra,
            kind: 'ADJUSTMENT',
            tags,
            refundOf: original(target.id, target.amount, target.categoryId!, [...target.tags!]),
          })
        }
        return row(`r${index}`, cents + 2_000, {
          ...extra,
          kind: 'INCOME',
          tags: [...tags, 'pix'],
          allocations: [
            part(target.id, Math.min(cents, 1_000), target.categoryId!, [...target.tags!]),
            part('outro', 500, 'mercado'),
          ],
        })
      })

      const result = computeTransportOverview(input([...expenses, ...refunds]))
      const { workCents, personalCents, unmarkedCents } = result.byPurpose
      expect(workCents + personalCents + unmarkedCents).toBe(result.spentCents)
      expect(new Set(result.items.map((item) => item.id)).size).toBe(result.items.length)
    }
  })
})

describe('CA-05 e marcação de estorno sem vínculo', () => {
  it('trocar a finalidade não muda a conversão do Flex, inclusive em estornos', () => {
    const rows = [
      row('a', -3_000, { tags: ['credito', 'lazer'] }),
      row('e', 700, { kind: 'ADJUSTMENT', tags: ['estorno'] }),
      row('p', 900, { kind: 'INCOME', tags: ['estorno', 'pix', 'pessoal'] }),
    ]
    for (const item of rows) {
      for (const purpose of ['WORK', 'PERSONAL', null] as const) {
        const marked = { ...item, tags: withPurpose(item.tags!, purpose) }
        expect(toFlexTxs(marked)).toEqual(toFlexTxs(item))
      }
    }
  })

  it('marca um estorno sem vínculo e preserva a tag estorno', async () => {
    const env = makeLedgerEnv()
    const { transaction } = await env.svc.createTransaction(env.ctx, {
      accountId: 'acc-a',
      kind: 'ADJUSTMENT',
      amount: 700,
      date: day('2026-10-06'),
      description: 'Estorno Exemplo',
      categoryId: 'app-taxi',
      tags: ['estorno'],
    })
    const result = await markTransportPurpose(
      USER,
      { items: [{ id: transaction.id, purpose: 'WORK' }] },
      { categories: { listCategories: async () => CATEGORIES }, ledger: env.svc },
    )
    expect(result.changed).toEqual([{ id: transaction.id, previous: null }])
    expect(env.repo.txns.get(transaction.id)).toMatchObject({
      amount: 700,
      tags: ['estorno', 'trabalho'],
    })
  })
})

describe('defeito conhecido (parecer do QA)', () => {
  // RN-05/RN-08: devolução de gasto A MARCAR de outro ciclo entra em "a marcar" sem item na
  // lista: o cartão mostra "A marcar −X" e não há o que tocar. Remover o `.fails` ao corrigir.
  it.fails('todo valor a marcar tem um item para marcar', () => {
    const result = computeTransportOverview(
      input([
        row('r', 1_000, {
          kind: 'ADJUSTMENT',
          tags: ['estorno'],
          refundOf: original('anterior', -3_000),
        }),
      ]),
    )
    expect(result.byPurpose.unmarkedCents === 0 || result.pendingCount > 0).toBe(true)
  })
})
