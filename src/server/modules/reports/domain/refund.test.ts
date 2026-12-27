import { describe, expect, it } from 'vitest'

import { toFlexTx, type BudgetLedgerRow } from '@/server/modules/budget/domain/ledger-rows'

import { analyze, toTxnLine } from './analyze'
import { buildCashflow } from './cashflow'
import { buildCategoryBreakdown } from './by-category'
import { buildNatureSplit } from './nature-split'
import { isRefund, refundRole, refundSummary } from './refund'
import { sameCounterparty, suggestRefundPairs, suggestSameDayPairs } from './refund-match'
import { toReportTxn, type ReportRow } from './report-row'
import type { ReportTxn } from './types'

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const period = { from: '2030-01-01', to: '2030-01-31' }
const checking = { id: 'a1', name: 'sintetico-conta', type: 'CHECKING' }
const card = { id: 'c1', name: 'sintetico-cartao', type: 'CREDIT_CARD' }
const market = {
  id: 'cat',
  key: 'mercado',
  name: 'Mercado',
  icon: null,
  colorKey: null,
  nature: 'NEED' as const,
  parent: null,
}
const salary = { ...market, id: 'cat-s', key: 'reembolsos', name: 'Reembolsos' }

const row = (patch: Partial<ReportRow>): ReportRow => ({
  id: 'x',
  date: day('2030-01-10'),
  amount: -5000,
  kind: 'EXPENSE',
  status: 'CLEARED',
  description: 'sintetico-loja',
  tags: [],
  excludeFromBudget: false,
  account: checking,
  category: market,
  ...patch,
})

const linkedExpense = {
  id: 'g',
  date: day('2030-01-10'),
  amount: -5000,
  description: 'sintetico-loja',
  excludeFromBudget: false,
  category: market,
}

const linkedRefund = (patch: Record<string, unknown> = {}) => ({
  id: 'e',
  date: day('2030-01-11'),
  amount: 5000,
  description: 'sintetico-volta',
  kind: 'ADJUSTMENT',
  status: 'CLEARED',
  tags: ['estorno'],
  account: { type: 'CHECKING' },
  ...patch,
})

/** As quatro formas que um estorno ligado assume no ledger. */
const FORMS: Array<[string, Partial<ReportRow>]> = [
  ['ajuste com tag, sem vínculo', { kind: 'ADJUSTMENT', tags: ['estorno'] }],
  [
    'ajuste com tag, vinculado',
    { kind: 'ADJUSTMENT', tags: ['estorno'], refundOfId: 'g', refundOf: linkedExpense },
  ],
  [
    'entrada vinculada fora do cartão',
    { kind: 'INCOME', refundOfId: 'g', refundOf: linkedExpense, category: salary },
  ],
  [
    'crédito no cartão vinculado',
    { kind: 'INCOME', account: card, refundOfId: 'g', refundOf: linkedExpense },
  ],
]

describe('regra única de estorno e papel', () => {
  it('renda comum não é estorno nem ganha selo', () => {
    const income = toReportTxn(row({ kind: 'INCOME', amount: 100_000, tags: ['pix'] }))
    expect(isRefund(income)).toBe(false)
    expect(refundRole(income)).toBeNull()
    expect(toTxnLine(income)).toMatchObject({
      role: null,
      refund: false,
      income: true,
      refundStatus: null,
    })
  })

  it('crédito de pagamento de fatura não ganha selo', () => {
    const payment = row({
      kind: 'ADJUSTMENT',
      amount: 5000,
      account: card,
      tags: ['estorno'],
      description: 'Pagamento recebido',
    })
    expect(refundRole(payment)).toBeNull()
    expect(toTxnLine(toReportTxn(payment))).toMatchObject({ refund: false, income: false })
  })

  it('reembolso pede as duas tags e entrada; desconto de antecipação não tem papel', () => {
    const base = row({ kind: 'ADJUSTMENT', amount: 5000 })
    expect(refundRole({ ...base, tags: ['estorno'] })).toBe('estorno')
    expect(refundRole({ ...base, tags: ['estorno', 'pix'] })).toBe('reembolso')
    expect(refundRole({ ...base, tags: ['pix'] })).toBeNull()
    expect(
      refundRole({ ...base, kind: 'INCOME', account: card, occurrenceKey: 'advance:1' }),
    ).toBeNull()
  })

  it('quanto voltou e quanto ficou', () => {
    expect(refundSummary(-5000, [])).toBeNull()
    expect(refundSummary(-5000, [{ amount: 2000 }, { amount: 3000 }])).toEqual({
      situation: 'estornado',
      returnedCents: 5000,
      remainingCents: 0,
    })
    expect(refundSummary(-5000, [{ amount: 1000 }])).toMatchObject({
      situation: 'estornado-em-parte',
      remainingCents: 4000,
    })
  })

  it('o gasto traz os estornos de qualquer período, sem os previstos', () => {
    const expense = toReportTxn(
      row({
        id: 'g',
        refunds: [
          linkedRefund({ id: 'b', date: day('2030-02-02'), amount: 1000 }),
          linkedRefund({ id: 'a', amount: 1000, tags: ['estorno', 'pix'] }),
          linkedRefund({ id: 'p', status: 'PLANNED' }),
        ],
      }),
    )
    expect(expense.refunds?.map((r) => [r.id, r.role])).toEqual([
      ['a', 'reembolso'],
      ['b', 'estorno'],
    ])
    expect(toTxnLine(expense).refundStatus).toMatchObject({
      situation: 'estornado-em-parte',
      returnedCents: 2000,
      remainingCents: 3000,
    })
  })
})

describe.each(FORMS)('sem abater duas vezes: %s', (_name, patch) => {
  const txns: ReportTxn[] = [
    toReportTxn(row({ id: 'g', amount: -8000, refunds: patch.refundOfId ? [linkedRefund()] : [] })),
    toReportTxn(row({ id: 'e', amount: 5000, description: 'sintetico-volta', ...patch })),
  ]

  it('relatórios abatem uma vez e não contam como renda', () => {
    const report = analyze(txns, period)
    expect(report.totals).toMatchObject({ income: 0, expense: 3000, refunds: 5000 })
    expect(report.totals.averageMonthlyIncome).toBe(0)
    expect(report.incomeBySource).toEqual([])
    expect(buildCategoryBreakdown(txns, period, period).total).toBe(3000)
    expect(buildNatureSplit(txns, period).total).toBe(3000)
  })

  it('o fluxo de caixa separa o que voltou', () => {
    const cash = txns.filter((txn) => txn.account.type !== 'CREDIT_CARD')
    const { totals } = buildCashflow(cash, period)
    expect(totals.refunds).toBe(totals.inflow)
  })

  it('o Flex abate uma vez, na categoria do gasto', () => {
    const flex = toFlexTx({
      id: 'e',
      date: '2030-01-11',
      amount: 5000,
      categoryId: patch.category === salary ? salary.id : null,
      kind: patch.kind as BudgetLedgerRow['kind'],
      status: 'CLEARED',
      excludeFromBudget: false,
      refundOf: patch.refundOfId
        ? { kind: 'EXPENSE', excludeFromBudget: false, categoryId: 'cat' }
        : null,
      tags: patch.tags,
      description: 'sintetico-volta',
      accountType: patch.account === card ? 'CREDIT_CARD' : 'CHECKING',
    })
    // Crédito de cartão sem tag nem vínculo não entra aqui: todas as formas acima abatem.
    expect(flex).toMatchObject({ kind: 'EXPENSE', amountCents: -5000 })
    if (patch.refundOfId) expect(flex.categoryId).toBe('cat')
  })
})

describe('Flex: estorno de tarifa não abate', () => {
  it('a tarifa não entra no flex, o estorno dela também não', () => {
    expect(
      toFlexTx({
        id: 'e',
        date: '2030-01-11',
        amount: 500,
        categoryId: null,
        kind: 'ADJUSTMENT',
        status: 'CLEARED',
        excludeFromBudget: false,
        refundOf: { kind: 'FEE', excludeFromBudget: false },
        tags: ['estorno'],
        accountType: 'CHECKING',
      }).kind,
    ).toBe('ADJUSTMENT')
  })
})

describe('emparelhamento', () => {
  const side = (id: string, date: string, description = 'sintetico-loja') => ({
    id,
    accountId: 'a1',
    date: day(date),
    amount: 5000,
    descriptions: [description],
  })
  const charge = (id: string, date: string, description?: string) => ({
    ...side(id, date, description),
    remaining: 5000,
  })

  it('cada estorno fica com a cobrança mais próxima, sem sobrar par possível', () => {
    const { pairs } = suggestRefundPairs(
      [side('r2', '2030-01-12'), side('r1', '2030-01-11')],
      [charge('g1', '2030-01-01'), charge('g2', '2030-01-11')],
    )
    expect(pairs).toEqual([
      { refundId: 'r2', expenseId: 'g2' },
      { refundId: 'r1', expenseId: 'g1' },
    ])
  })

  it('o nome mais parecido ganha de um que só contém', () => {
    const { pairs } = suggestRefundPairs(
      [side('r', '2030-01-10', 'Estorno de compra Padaria Sintética')],
      [charge('g1', '2030-01-10', 'Padaria Sintética'), charge('g2', '2030-01-10', 'Padaria')],
    )
    expect(pairs).toEqual([{ refundId: 'r', expenseId: 'g1' }])
  })

  it('gasto já devolvido por inteiro não é candidato', () => {
    expect(
      suggestRefundPairs(
        [side('r', '2030-01-10')],
        [{ ...charge('g', '2030-01-10'), remaining: 0 }],
      ).unpaired,
    ).toEqual(['r'])
  })
})

describe('mesma contraparte (FC2-EX-23)', () => {
  it.each([
    ['SINTETICO APP LTDA', 'Transferência enviada pelo Pix - Sintético App - 000', true],
    ['Pix recebido de SINTETICO APP S.A.', 'PIX ENVIADO SINTETICO APP', true],
    ['SINTETICOAPP', 'Sinteticoapp *viagem', false],
    ['SINTETICO APP LTDA', 'SINTETICO MERCADO LTDA', false],
    ['SINTETICO LOJA A', 'SINTETICO LOJA B', false],
    ['SINTETICO APP', 'SINTETICO APPLE', false],
    ['SINTETICO BANCO', 'Pix enviado - sintetico-amigo - SINTETICO BANCO', false],
    ['Pix recebido', 'Pix enviado', false],
  ])('"%s" e "%s": %s', (refund, expense, same) => {
    expect(sameCounterparty([refund], [expense])).toBe(same)
  })

  const side = (id: string, patch: Record<string, unknown> = {}) => ({
    id,
    accountId: 'a1',
    date: day('2030-01-10'),
    amount: 5000,
    remaining: 5000,
    descriptions: ['SINTETICO APP LTDA'],
    ...patch,
  })

  it('só com um único gasto da mesma conta, valor, dia e contraparte, com saldo', () => {
    const pairs = (...expenses: ReturnType<typeof side>[]) =>
      suggestSameDayPairs([side('r')], expenses)
    expect(pairs(side('g'))).toEqual([
      { refundId: 'r', expenseId: 'g', reason: 'mesma-contraparte-mesmo-dia' },
    ])
    expect(pairs(side('g'), side('h'))).toEqual([])
    for (const patch of [
      { accountId: 'c1' },
      { date: day('2030-01-09') },
      { amount: 5001 },
      { remaining: 0 },
      { descriptions: ['sintetico-outro'] },
    ]) {
      expect(pairs(side('g', patch))).toEqual([])
    }
  })
})
