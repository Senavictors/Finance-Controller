import { describe, expect, it } from 'vitest'

import { classifyCharge } from './charge-description'
import { buildInterestReport } from './interest-paid'
import type { ReportTxn } from './types'

const txn = (description: string, amount = -1_000): ReportTxn => ({
  id: description,
  date: new Date('2026-12-10T12:00:00.000Z'),
  amount,
  kind: 'EXPENSE',
  status: 'CLEARED',
  description,
  tags: [],
  excludeFromBudget: false,
  account: { id: 'a', name: 'sintetico-conta', type: 'CHECKING' },
  category: null,
  rootCategory: null,
})

describe('classifyCharge', () => {
  it.each([
    ['JUROS SALDO DEVEDOR', 'interest'],
    ['Encargos sintetico', 'interest'],
    ['Juros de mora', 'interest'],
    ['IOF sobre juros', 'iof'],
    ['TARIFA sintetico pacote', 'fees'],
    ['Anuidade cartão', 'fees'],
    ['Multa por atraso', 'penalties'],
  ])('%s', (description, kind) => {
    expect(classifyCharge(description)).toBe(kind)
  })

  it.each(['Seguros sintetico', 'Amora sintetico', 'Multiplus sintetico', 'Mercado sintetico'])(
    'ignora %s',
    (description) => expect(classifyCharge(description)).toBeNull(),
  )
})

describe('buildInterestReport por descrição', () => {
  it('soma encargos sem categoria, separando juros de tarifas e impostos', () => {
    const report = buildInterestReport(
      [txn('JUROS SALDO DEVEDOR', -3_000), txn('IOF sintetico', -200), txn('Mercado sintetico')],
      [],
      { from: '2026-12-01', to: '2026-12-31' },
      { from: '2026-11-01', to: '2026-11-30' },
    )
    expect(report.total).toBe(3_200)
    expect(report.byOrigin.map((o) => [o.key, o.total])).toEqual([
      ['account', 3_000],
      ['iof', 200],
    ])
  })
})
