import { describe, expect, it } from 'vitest'

import { analyze, monthsBetween } from './analyze'
import type { ReportCategoryRef, ReportTxn } from './types'

const cat = (key: string, name: string, nature: ReportCategoryRef['nature'] = 'NEED') => ({
  id: `cat-${key}`,
  key,
  name,
  icon: null,
  colorKey: null,
  nature,
})
const mercado = cat('mercado', 'Mercado')
const lazer = cat('lazer', 'Lazer', 'WANT')
const cinema = cat('cinema', 'Cinema', 'WANT')
const salario = cat('salario-clt', 'Salário', null)

let seq = 0
function txn(over: Omit<Partial<ReportTxn>, 'date'> & { date: string; amount: number }): ReportTxn {
  seq += 1
  const { date, ...rest } = over
  return {
    id: `t${seq}`,
    kind: over.amount > 0 ? 'INCOME' : 'EXPENSE',
    status: 'CLEARED',
    description: 'Loja sintética',
    tags: [],
    excludeFromBudget: false,
    account: { id: 'acc-1', name: 'Conta Teste', type: 'CHECKING' },
    category: mercado,
    rootCategory: mercado,
    ...rest,
    date: new Date(`${date}T12:00:00.000Z`),
  }
}

const period = { from: '2030-01-01', to: '2030-03-31' }

describe('monthsBetween', () => {
  it('lista os meses do período, virando o ano', () => {
    expect(monthsBetween('2029-11-15', '2030-02-01')).toEqual([
      '2029-11',
      '2029-12',
      '2030-01',
      '2030-02',
    ])
  })
})

describe('analyze', () => {
  it('pagamento de fatura não abate gasto nem vira renda; o estorno abate', () => {
    const card = { id: 'acc-2', name: 'Cartão Teste', type: 'CREDIT_CARD' }
    const report = analyze(
      [
        txn({ date: '2030-01-10', amount: -30000, account: card }),
        txn({ date: '2030-01-11', amount: 5000, account: card }),
        txn({ date: '2030-01-20', amount: 30000, account: card, kind: 'CARD_PAYMENT' }),
        txn({ date: '2030-01-21', amount: 7000, account: card, description: 'Pagamento recebido' }),
        txn({
          date: '2030-01-22',
          amount: 8000,
          account: card,
          kind: 'ADJUSTMENT',
          tags: ['estorno'],
          description: 'Pagamento efetuado',
        }),
      ],
      period,
    )
    expect(report.totals).toMatchObject({ income: 0, expense: 25000, refunds: 5000 })
  })

  it('soma entradas e gastos, abate estornos e ignora o que não é orçamento', () => {
    const report = analyze(
      [
        txn({ date: '2030-01-05', amount: 500000, category: salario, rootCategory: salario }),
        txn({ date: '2030-01-10', amount: -30000 }),
        txn({ date: '2030-02-10', amount: -20000, category: cinema, rootCategory: lazer }),
        txn({ date: '2030-02-11', amount: 5000, kind: 'ADJUSTMENT', tags: ['estorno'] }),
        txn({ date: '2030-02-12', amount: 99999, kind: 'ADJUSTMENT', excludeFromBudget: true }),
        txn({ date: '2030-02-13', amount: -70000, kind: 'TRANSFER' }),
        txn({ date: '2030-03-20', amount: -10000, status: 'PLANNED' }),
        txn({ date: '2031-01-01', amount: -10000 }),
      ],
      period,
    )

    expect(report.totals).toMatchObject({
      income: 500000,
      expense: 45000,
      net: 455000,
      refunds: 5000,
    })
    expect(report.totals.savingsRate).toBeCloseTo(0.91)
    expect(report.months).toEqual(['2030-01', '2030-02', '2030-03'])
    expect(report.byMonth.map((point) => point.expense)).toEqual([30000, 15000, 0])
    expect(report.byCategory.map((slice) => [slice.key, slice.total])).toEqual([
      ['mercado', 25000],
      ['lazer', 20000],
    ])
    expect(report.byCategory[1]!.children).toEqual([
      { key: 'cinema', name: 'Cinema', total: 20000, count: 1 },
    ])
    expect(report.byCategory[0]!.monthly).toEqual([30000, -5000, 0])
    expect(report.incomeBySource[0]).toMatchObject({ key: 'salario-clt', total: 500000, share: 1 })
    expect(report.upcoming).toHaveLength(1)
    expect(report.biggest[0]).toMatchObject({ amount: -30000, date: '2030-01-10' })
  })

  it('agrupa por forma de pagamento, natureza e estabelecimento', () => {
    const report = analyze(
      [
        txn({ date: '2030-01-10', amount: -1000, tags: ['pix'], description: 'Padaria Sintética' }),
        txn({
          date: '2030-01-11',
          amount: -3000,
          tags: ['credito'],
          description: 'padaria sintética',
        }),
        txn({ date: '2030-01-12', amount: -6000, category: lazer, rootCategory: lazer }),
      ],
      period,
    )
    expect(report.byMethod.map((item) => [item.key, item.total])).toEqual([
      ['outros', 6000],
      ['credito', 3000],
      ['pix', 1000],
    ])
    expect(report.byNature.find((item) => item.key === 'WANT')).toMatchObject({
      total: 6000,
      share: 0.6,
    })
    expect(report.topMerchants.find((item) => item.count === 2)).toMatchObject({
      total: 4000,
      average: 2000,
    })
  })

  it('aponta déficit, meses no vermelho e gastos pequenos repetidos', () => {
    const txns = [
      txn({ date: '2030-01-05', amount: 100000, category: salario, rootCategory: salario }),
      txn({ date: '2030-01-06', amount: -150000 }),
      txn({ date: '2030-02-05', amount: 100000, category: salario, rootCategory: salario }),
      txn({ date: '2030-02-06', amount: -120000 }),
      ...Array.from({ length: 12 }, (_, day) =>
        txn({
          date: `2030-03-${String(day + 1).padStart(2, '0')}`,
          amount: -1500,
          description: 'Café',
        }),
      ),
    ]
    const ids = analyze(txns, period).insights.map((insight) => insight.id)
    expect(ids).toEqual(expect.arrayContaining(['deficit', 'red-months', 'small-frequent']))
    expect(ids[0]).toBe('deficit')
  })

  it('reconhece sobra e não inventa diagnóstico sem dados', () => {
    const report = analyze(
      [
        txn({ date: '2030-01-05', amount: 100000, category: salario, rootCategory: salario }),
        txn({ date: '2030-01-06', amount: -40000 }),
      ],
      period,
    )
    expect(report.insights.map((insight) => insight.id)).toContain('surplus')
    expect(analyze([], period).insights).toEqual([])
  })
})
