import { describe, expect, it } from 'vitest'

import { analyze } from './analyze'
import { buildCategoryBreakdown } from './by-category'
import { buildCashflow } from './cashflow'
import { buildInterestReport } from './interest-paid'
import { buildNatureSplit } from './nature-split'
import { resolvePeriod } from './period-options'
import type { ReportCategoryRef, ReportNature, ReportTxn } from './types'

const PERIOD = { from: '2027-03-01', to: '2027-04-30' }
const PREVIOUS = { from: '2027-01-01', to: '2027-02-28' }

const category = (key: string, nature: ReportNature | null = null): ReportCategoryRef => ({
  id: key,
  key,
  name: `sintetico-${key}`,
  icon: null,
  colorKey: null,
  nature,
})

let sequence = 0
function txn(
  day: string,
  amount: number,
  patch: Partial<Omit<ReportTxn, 'account'>> & { account?: string } = {},
): ReportTxn {
  sequence += 1
  const { account = 'CHECKING', ...rest } = patch
  return {
    id: `sintetico-${sequence}`,
    date: new Date(`${day}T12:00:00.000Z`),
    amount,
    kind: amount > 0 ? 'INCOME' : 'EXPENSE',
    status: 'CLEARED',
    description: 'sintetico',
    tags: [],
    excludeFromBudget: false,
    account: { id: account, name: `sintetico-${account}`, type: account },
    category: null,
    rootCategory: rest.category ?? null,
    ...rest,
  }
}

describe('resolvePeriod', () => {
  it('cobre meses cheios e o período anterior de mesmo tamanho, virando o ano', () => {
    expect(resolvePeriod('3m', '2027-02-10')).toEqual({
      key: '3m',
      from: '2026-12-01',
      to: '2027-02-28',
      previous: { from: '2026-09-01', to: '2026-11-30' },
    })
    expect(resolvePeriod('anterior', '2027-01-15')).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-31',
      previous: { from: '2026-11-01', to: '2026-11-30' },
    })
    expect(resolvePeriod('invalido', '2027-06-01').key).toBe('6m')
  })
})

describe('buildCashflow', () => {
  it('soma caixa e acumulado; ignora cartão, transferência, ajuste, previsto e fora do período', () => {
    const result = buildCashflow(
      [
        txn('2027-03-05', 450000),
        txn('2027-03-06', 10000, { kind: 'ADJUSTMENT', tags: ['estorno'] }),
        txn('2027-03-07', -80000),
        txn('2027-03-08', -120000, { kind: 'CARD_PAYMENT' }),
        txn('2027-03-08', 120000, { kind: 'CARD_PAYMENT', account: 'CREDIT_CARD' }),
        txn('2027-03-09', -30000, { account: 'CREDIT_CARD' }),
        txn('2027-03-10', -50000, { kind: 'TRANSFER' }),
        txn('2027-03-11', 7000, { kind: 'ADJUSTMENT' }),
        txn('2027-03-12', -9000, { status: 'PLANNED' }),
        txn('2027-04-30', -1000, { kind: 'FEE' }),
        txn('2027-05-01', -99999),
      ],
      PERIOD,
    )
    expect(result.totals).toMatchObject({ inflow: 460000, outflow: 201000, net: 259000 })
    expect(result.months.map((m) => [m.month, m.net, m.cumulative])).toEqual([
      ['2027-03', 260000, 260000],
      ['2027-04', -1000, 259000],
    ])
  })

  it('período vazio devolve meses zerados', () => {
    const result = buildCashflow([], PERIOD)
    expect(result.months).toHaveLength(2)
    expect(result.totals).toEqual({ inflow: 0, outflow: 0, refunds: 0, net: 0, count: 0 })
  })
})

describe('buildNatureSplit', () => {
  it('usa a natureza da categoria, herda da raiz, abate estorno e exclui juros', () => {
    const split = buildNatureSplit(
      [
        txn('2027-03-01', -60000, { category: category('mercado', 'NEED') }),
        txn('2027-03-02', -8000, {
          category: category('streaming'),
          rootCategory: category('lazer', 'WANT'),
        }),
        txn('2027-03-03', 3000, {
          kind: 'ADJUSTMENT',
          tags: ['estorno'],
          category: category('lazer', 'WANT'),
        }),
        txn('2027-03-04', -10000, { account: 'CREDIT_CARD', status: 'PENDING' }),
        txn('2027-03-05', -5000, { kind: 'INTEREST' }),
        txn('2027-03-06', -4000, { excludeFromBudget: true }),
      ],
      PERIOD,
    )
    expect(split.total).toBe(75000)
    expect(split.parts.map((p) => [p.key, p.total])).toEqual([
      ['MUST', 0],
      ['NEED', 60000],
      ['WANT', 5000],
      ['NONE', 10000],
    ])
    expect(split.parts.reduce((sum, p) => sum + p.share, 0)).toBeCloseTo(1)
  })
})

describe('buildCategoryBreakdown', () => {
  it('mantém 9 categorias, agrupa o resto, separa sem categoria e compara com o anterior', () => {
    const txns = Array.from({ length: 12 }, (_, index) =>
      txn('2027-03-10', -(12000 - index * 1000), { category: category(`c${index}`) }),
    )
    txns.push(txn('2027-03-11', -500))
    txns.push(txn('2027-02-10', -10000, { category: category('c0') }))
    const result = buildCategoryBreakdown(txns, PERIOD, PREVIOUS)
    expect(result.lines.map((line) => line.name).slice(-2)).toEqual(['Outros', 'Sem categoria'])
    expect(result.lines).toHaveLength(11)
    expect(result.lines.at(-2)?.total).toBe(3000 + 2000 + 1000)
    expect(result.lines[0]?.deltaPct).toBe(20)
    expect(result.lines[1]?.deltaPct).toBeNull()
    expect(result.lines.reduce((sum, line) => sum + line.total, 0)).toBe(result.total)
  })
})

describe('buildInterestReport', () => {
  it('separa por origem e mês, soma juros de parcela paga e compara com o anterior', () => {
    const report = buildInterestReport(
      [
        txn('2027-03-05', -3000, { kind: 'INTEREST' }),
        txn('2027-04-05', -2500, { kind: 'INTEREST' }),
        txn('2027-03-06', -4000, { kind: 'INTEREST', account: 'CREDIT_CARD', status: 'PENDING' }),
        txn('2027-03-07', -1500, { kind: 'FEE', category: category('iof') }),
        txn('2027-03-08', -900, { category: category('anuidade-cartao') }),
        txn('2027-03-09', -9000, { kind: 'INTEREST', status: 'PLANNED' }),
        txn('2027-03-09', -9000, { category: category('parcelas-emprestimos') }),
        txn('2027-02-09', -8000, { kind: 'INTEREST' }),
      ],
      [
        { paidAt: new Date('2027-04-10T12:00:00.000Z'), interestCents: 2000 },
        { paidAt: new Date('2026-06-10T12:00:00.000Z'), interestCents: 7000 },
      ],
      PERIOD,
      PREVIOUS,
    )
    expect(report.total).toBe(13900)
    expect(Object.fromEntries(report.byOrigin.map((o) => [o.key, o.total]))).toEqual({
      account: 5500,
      card: 4000,
      loan: 2000,
      iof: 1500,
      fees: 900,
    })
    expect(report.byMonth).toEqual([
      { month: '2027-03', total: 9400 },
      { month: '2027-04', total: 4500 },
    ])
    expect(report.deltaPct).toBe(73.8)
  })
})

describe('estorno de cartão (crédito INCOME no cartão)', () => {
  const lazer = category('lazer', 'WANT')
  const card = { account: 'CREDIT_CARD', category: lazer }
  const txns = [
    txn('2027-03-05', -10_000, card),
    txn('2027-03-20', 4_000, card),
    txn('2027-03-25', 7_000, { account: 'CREDIT_CARD', kind: 'CARD_PAYMENT' }),
    txn('2027-03-25', 1_000, { kind: 'INCOME' }),
  ]

  it('abate categorias e Must/Need/Want', () => {
    expect(buildCategoryBreakdown(txns, PERIOD, PREVIOUS).total).toBe(6_000)
    const split = buildNatureSplit(txns, PERIOD)
    expect(split.parts.find((part) => part.key === 'WANT')!.total).toBe(6_000)
  })

  it('abate o gasto no relatório base e não vira renda', () => {
    const report = analyze(txns, PERIOD)
    expect(report.totals).toMatchObject({ income: 1_000, expense: 6_000, refunds: 4_000 })
    expect(report.byCategory[0]!.total).toBe(6_000)
  })

  it('não mexe no caixa', () => {
    expect(buildCashflow(txns, PERIOD).totals).toMatchObject({ inflow: 1_000, outflow: 0 })
  })
})
