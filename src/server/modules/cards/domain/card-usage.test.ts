import { describe, expect, it } from 'vitest'

import { cardUsage } from './card-usage'

describe('cardUsage', () => {
  const limit = 500_000

  it('soma faturas em aberto e compras sem fatura', () => {
    const usage = cardUsage({
      limit,
      statements: [
        { total: 40_000, paid: 10_000 },
        { total: 20_000, paid: 0 },
      ],
      unbilled: [{ kind: 'EXPENSE', amount: -5_000 }],
    })
    expect(usage).toEqual({ used: 55_000, available: 445_000, excess: 0 })
  })

  it('pagamento sem a compra correspondente não zera o usado', () => {
    const usage = cardUsage({
      limit,
      statements: [
        { total: 0, paid: 90_000 },
        { total: 30_000, paid: 0 },
      ],
      unbilled: [{ kind: 'CARD_PAYMENT', amount: 90_000 }],
    })
    expect(usage.used).toBe(30_000)
  })

  it('estorno maior que a fatura abate as outras', () => {
    const usage = cardUsage({
      limit,
      statements: [
        { total: -5_000, paid: 0 },
        { total: 60_000, paid: 0 },
      ],
      unbilled: [],
    })
    expect(usage.used).toBe(55_000)
  })

  it('informa o que passou do limite', () => {
    expect(
      cardUsage({ limit: 10_000, statements: [{ total: 15_000, paid: 0 }], unbilled: [] }),
    ).toEqual({ used: 10_000, available: 0, excess: 5_000 })
  })
})
