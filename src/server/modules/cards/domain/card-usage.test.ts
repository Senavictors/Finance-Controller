import { describe, expect, it } from 'vitest'

import { cardUsage, type CardUsageTxn } from './card-usage'

const today = new Date('2026-10-05T12:00:00.000Z')
const future = new Date('2026-11-05T12:00:00.000Z')

function txn(patch: Partial<CardUsageTxn> & Pick<CardUsageTxn, 'amount'>): CardUsageTxn {
  return {
    kind: 'EXPENSE',
    statementId: null,
    status: 'CLEARED',
    date: today,
    seriesId: null,
    tags: [],
    description: 'sintetico',
    ...patch,
  }
}

describe('cardUsage', () => {
  const limit = 500_000
  const usageOf = (...transactions: CardUsageTxn[]) => cardUsage({ limit, today, transactions })
  const openStatement = txn({ amount: -30_000, statementId: 'sintetico-fatura' })

  it('soma faturas em aberto (menos o já pago) e compras sem fatura', () => {
    const usage = usageOf(
      txn({ amount: -40_000, statementId: 'sintetico-a' }),
      txn({ amount: 10_000, kind: 'CARD_PAYMENT', statementId: 'sintetico-a' }),
      txn({ amount: -20_000, statementId: 'sintetico-b' }),
      txn({ amount: -5_000 }),
    )
    expect(usage).toEqual({ used: 55_000, available: 445_000, excess: 0 })
  })

  it('pagamento sem a compra correspondente não zera o usado', () => {
    const usage = usageOf(
      openStatement,
      txn({ amount: 90_000, kind: 'CARD_PAYMENT', statementId: 'sintetico-antiga' }),
      txn({ amount: 90_000, kind: 'CARD_PAYMENT' }),
    )
    expect(usage.used).toBe(30_000)
  })

  it('estorno maior que a fatura abate as outras', () => {
    const usage = usageOf(
      txn({ amount: 5_000, kind: 'INCOME', statementId: 'sintetico-credito' }),
      txn({ amount: -60_000, statementId: 'sintetico-b' }),
    )
    expect(usage.used).toBe(55_000)
  })

  it.each([
    ['positivo', [90_000]],
    ['negativo', [-90_000]],
    ['positivo e negativo', [90_000, -70_000]],
  ])('acerto de saldo %s sem fatura não altera o usado', (_, amounts) => {
    const adjustments = amounts.map((amount) => txn({ kind: 'ADJUSTMENT', amount }))
    expect(usageOf(openStatement, ...adjustments).used).toBe(30_000)
  })

  it('estorno importado (tag) sem fatura abate', () => {
    const refund = txn({ kind: 'ADJUSTMENT', amount: 8_000, tags: ['estorno'] })
    expect(usageOf(openStatement, refund).used).toBe(22_000)
  })

  it.each(['ADJUSTMENT', 'INCOME'] as const)(
    'pagamento gravado como crédito (%s) sem fatura não abate',
    (kind) => {
      const payment = txn({
        kind,
        amount: 30_000,
        tags: ['estorno'],
        description: 'Pagamento recebido',
      })
      expect(usageOf(txn({ amount: -80_000 }), payment).used).toBe(80_000)
    },
  )

  it('estorno importado legítimo sem fatura abate a compra', () => {
    const refund = txn({
      kind: 'ADJUSTMENT',
      amount: 10_000,
      tags: ['estorno'],
      description: 'Estorno Loja Sintetica',
    })
    expect(usageOf(txn({ amount: -80_000 }), refund).used).toBe(70_000)
  })

  it('parcela futura de compra já feita ocupa limite', () => {
    const installment = txn({
      amount: -10_000,
      statementId: 'sintetico-futura',
      status: 'PLANNED',
      date: future,
    })
    expect(usageOf(openStatement, installment).used).toBe(40_000)
  })

  it.each([
    ['com fatura', 'sintetico-futura'],
    ['sem fatura', null],
  ])('assinatura futura prevista (%s) não ocupa limite', (_, statementId) => {
    const planned = txn({
      amount: -4_000,
      statementId,
      status: 'PLANNED',
      date: future,
      seriesId: 'sintetico-serie',
    })
    expect(usageOf(openStatement, planned).used).toBe(30_000)
  })

  it('assinatura prevista cuja data já chegou conta, mesmo antes do sync', () => {
    const due = txn({ amount: -4_000, status: 'PLANNED', seriesId: 'sintetico-serie' })
    expect(usageOf(openStatement, due).used).toBe(34_000)
  })

  it('usado + disponível = limite, e informa o que passou', () => {
    expect(cardUsage({ limit: 10_000, today, transactions: [txn({ amount: -15_000 })] })).toEqual({
      used: 10_000,
      available: 0,
      excess: 5_000,
    })
    const usage = usageOf(openStatement)
    expect(usage.used + usage.available).toBe(limit)
  })
})
