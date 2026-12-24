import { describe, expect, it } from 'vitest'
import { computeFlex } from './flex'
import type { FlexInput, FlexInputTx } from './types'

let sequence = 0
function tx(overrides: Partial<FlexInputTx>): FlexInputTx {
  return {
    id: `t${++sequence}`,
    date: '2026-10-03',
    amountCents: 1000,
    categoryId: 'delivery',
    excludeFromBudget: false,
    kind: 'EXPENSE',
    ...overrides,
  }
}

/** Ciclo de 30 dias, hoje no dia 10, flex R$ 900,00. */
function input(overrides: Partial<FlexInput> = {}): FlexInput {
  return {
    today: '2026-10-10',
    cycle: { start: '2026-10-01', end: '2026-10-30' },
    flexCents: 90_000,
    flexCategoryIds: ['delivery', 'mercado'],
    watchlists: [],
    transactions: [],
    ...overrides,
  }
}

const spending = [
  tx({ amountCents: 20_000 }),
  tx({ amountCents: 15_000, categoryId: 'mercado' }),
  tx({ amountCents: 5_000, categoryId: null }),
]

describe('computeFlex: números do ciclo', () => {
  it('soma gasto, restante, ideal e ritmo', () => {
    const result = computeFlex(input({ transactions: spending }))
    expect(result).toMatchObject({
      flexCents: 90_000,
      spentCents: 40_000,
      remainingCents: 50_000,
      idealSpentTodayCents: 30_000,
    })
    expect(result.pace).toBeCloseTo(1.3333, 4)
  })

  it('distribui por categoria, da maior para a menor, com "sem categoria" como null', () => {
    const { byCategory } = computeFlex(input({ transactions: spending }))
    expect(byCategory.map((item) => item.categoryId)).toEqual(['delivery', 'mercado', null])
    expect(byCategory[0]!.pctOfFlex).toBeCloseTo(22.2, 1)
    expect(byCategory[1]!.pctOfFlex).toBeCloseTo(16.7, 1)
    expect(byCategory[2]!.pctOfFlex).toBeCloseTo(5.6, 1)
    expect(byCategory[0]!.pace).toBeCloseTo(0.6667, 4)
    expect(byCategory.every((item) => item.status === 'OK')).toBe(true)
  })

  it('sem transações: ritmo zero', () => {
    const result = computeFlex(input())
    expect(result).toMatchObject({ spentCents: 0, pace: 0, byCategory: [], watch: [] })
  })

  it('flex zero: ritmo nulo e restante negativo igual ao gasto', () => {
    const result = computeFlex(input({ flexCents: 0, transactions: spending }))
    expect(result.pace).toBeNull()
    expect(result.remainingCents).toBe(-40_000)
    expect(result.byCategory[0]).toMatchObject({ pctOfFlex: 0, pace: null, status: 'OVER' })
  })

  it('primeiro dia do ciclo: dayIndex 1', () => {
    const result = computeFlex(input({ today: '2026-10-01' }))
    expect(result.idealSpentTodayCents).toBe(3_000)
  })

  it.each([
    ['2026-02-01', '2026-02-28', 28],
    ['2028-02-01', '2028-02-29', 29],
    ['2026-10-01', '2026-10-31', 31],
  ])('ciclo %s a %s usa %i dias no ideal', (start, end, days) => {
    const result = computeFlex(input({ today: start, cycle: { start, end } }))
    expect(result.idealSpentTodayCents).toBe(Math.floor(90_000 / days))
  })

  it('status por percentual do flex é estrito em 40% e 60% e parametrizável', () => {
    const statusOf = (amountCents: number, options = {}) =>
      computeFlex(input({ transactions: [tx({ amountCents })] }), options).byCategory[0]!.status
    expect(statusOf(36_000)).toBe('OK')
    expect(statusOf(36_001)).toBe('WARN')
    expect(statusOf(54_000)).toBe('WARN')
    expect(statusOf(54_001)).toBe('OVER')
    expect(statusOf(20_000, { warnAbovePct: 10, overAbovePct: 20 })).toBe('OVER')
  })

  it('rejeita valores que não são centavos inteiros', () => {
    expect(() => computeFlex(input({ flexCents: 10.5 }))).toThrow(/centavos inteiros/)
    expect(() => computeFlex(input({ transactions: [tx({ amountCents: 0.1 })] }))).toThrow(
      /centavos inteiros/,
    )
  })
})

describe('computeFlex: o que não é gasto flex', () => {
  it.each(['TRANSFER', 'CARD_PAYMENT', 'INTEREST', 'FEE', 'ADJUSTMENT', 'INCOME'] as const)(
    'ignora %s',
    (kind) => {
      expect(computeFlex(input({ transactions: [tx({ kind })] })).spentCents).toBe(0)
    },
  )

  it('ignora PLANNED, excluído do orçamento e categoria fora do balde FLEX', () => {
    const result = computeFlex(
      input({
        transactions: [
          tx({ status: 'PLANNED' }),
          tx({ excludeFromBudget: true }),
          tx({ categoryId: 'aluguel' }),
          tx({ status: 'PENDING', amountCents: 700 }),
        ],
      }),
    )
    expect(result.spentCents).toBe(700)
  })

  it('estorno (valor negativo) reduz o gasto', () => {
    const result = computeFlex(
      input({ transactions: [tx({ amountCents: 10_000 }), tx({ amountCents: -3_000 })] }),
    )
    expect(result.spentCents).toBe(7_000)
    expect(result.byCategory[0]!.spentCents).toBe(7_000)
  })

  it('vale a data da compra: a fatura vencer no mês seguinte não muda o ciclo', () => {
    // Compra em 02/10 numa fatura que vence em 05/11.
    const result = computeFlex(
      input({
        cycle: { start: '2026-10-01', end: '2026-10-31' },
        transactions: [
          tx({ date: '2026-10-02', amountCents: 500 }),
          tx({ date: '2026-10-31', amountCents: 30 }),
          tx({ date: '2026-11-01', amountCents: 9_000 }),
          tx({ date: '2026-09-30', amountCents: 9_000 }),
        ],
      }),
    )
    expect(result.spentCents).toBe(530)
  })
})

describe('computeFlex: watchlists', () => {
  const watchlists = [{ categoryId: 'delivery', limitCents: 20_000 }]

  it.each([
    [15_999, 'OK'],
    [16_000, 'WARN'],
    [19_999, 'WARN'],
    [20_000, 'OVER'],
    [25_000, 'OVER'],
  ])('gasto %i em limite 20000 = %s', (amountCents, status) => {
    const result = computeFlex(input({ watchlists, transactions: [tx({ amountCents })] }))
    expect(result.watch[0]).toMatchObject({ status, spentCents: amountCents })
    expect(result.byCategory[0]!.status).toBe(status)
  })

  it('informa o percentual do limite', () => {
    const result = computeFlex(input({ watchlists, transactions: [tx({ amountCents: 25_000 })] }))
    expect(result.watch[0]!.pct).toBe(125)
    expect(result.byCategory[0]!.pace).toBeCloseTo((25_000 * 30) / (20_000 * 10), 4)
  })

  it('soma as categorias membro sem contar duas vezes', () => {
    const result = computeFlex(
      input({
        watchlists: [
          {
            categoryId: 'mercado',
            limitCents: 10_000,
            memberCategoryIds: ['mercado', 'delivery', 'delivery'],
          },
        ],
        transactions: spending,
      }),
    )
    expect(result.watch[0]).toMatchObject({ spentCents: 35_000, status: 'OVER' })
  })

  it('sem gasto ou limite zero', () => {
    const result = computeFlex(
      input({
        watchlists: [...watchlists, { categoryId: 'mercado', limitCents: 0 }],
        transactions: [],
      }),
    )
    expect(result.watch.map((item) => [item.pct, item.status])).toEqual([
      [0, 'OK'],
      [0, 'OK'],
    ])
    const over = computeFlex(
      input({
        watchlists: [{ categoryId: 'delivery', limitCents: 0 }],
        transactions: [tx({})],
      }),
    )
    expect(over.watch[0]!.status).toBe('OVER')
  })
})
