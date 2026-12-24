import { describe, expect, it } from 'vitest'

import { suggestCardPayments, suggestTransfers, type CashMovement } from './detect'

const mov = (id: string, accountId: string, amount: number, date: string): CashMovement => ({
  id,
  accountId,
  accountName: `sintetico-${accountId}`,
  amount,
  date,
  description: 'sintetico',
})

describe('suggestTransfers', () => {
  it('pareia com 1 dia de diferença, inclusive na virada do ano', () => {
    const found = suggestTransfers([
      mov('o', 'a', -500, '2026-12-31'),
      mov('i', 'b', 500, '2027-01-01'),
    ])
    expect(found).toHaveLength(1)
  })

  it('não pareia com 2 dias, valor diferente ou mesma conta', () => {
    const out = mov('o', 'a', -500, '2026-10-01')
    expect(suggestTransfers([out, mov('i', 'b', 500, '2026-10-03')])).toEqual([])
    expect(suggestTransfers([out, mov('i', 'b', 501, '2026-10-01')])).toEqual([])
    expect(suggestTransfers([out, mov('i', 'a', 500, '2026-10-01')])).toEqual([])
  })

  it('marca como ambíguo quando há duas saídas possíveis', () => {
    const found = suggestTransfers([
      mov('o1', 'a', -500, '2026-10-01'),
      mov('o2', 'a', -500, '2026-10-01'),
      mov('i', 'b', 500, '2026-10-01'),
    ])
    expect(found.map((s) => s.ambiguous)).toEqual([true, true])
  })
})

describe('suggestCardPayments', () => {
  const statement = {
    statementId: 's',
    cardName: 'sintetico-cartao',
    statementKey: '2026-10',
    closingDate: '2026-10-10',
    dueDate: '2026-10-17',
    open: 1_000,
  }

  it('aceita o total; parcial só com descrição de fatura; nunca acima do aberto', () => {
    const pay = (amount: number, description = 'sintetico') => ({
      ...mov('p', 'a', -amount, '2026-10-17'),
      description,
    })
    expect(suggestCardPayments([pay(1_000)], [statement])).toHaveLength(1)
    expect(suggestCardPayments([pay(400)], [statement])).toEqual([])
    expect(suggestCardPayments([pay(400, 'Pagto fatura')], [statement])[0]!.total).toBe(false)
    expect(suggestCardPayments([pay(1_001, 'fatura')], [statement])).toEqual([])
  })
})
