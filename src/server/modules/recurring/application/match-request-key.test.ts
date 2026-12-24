import { describe, expect, it } from 'vitest'

import { createSeries } from './create-series'
import { matchIncomingTransaction } from './match-incoming-transaction'
import { bill, day, makeRecurringEnv, txnsOf, USER } from './test-helpers'

describe('matching de lançamento com chave de pedido (captura/conector)', () => {
  it('o previsto absorve sem perder a chave do pedido nem a da ocorrência', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill(), env.deps)
    const planned = txnsOf(env)[0]!
    const created = await env.ledger.svc.createTransaction(env.ledger.ctx, {
      accountId: 'acc-a',
      kind: 'EXPENSE',
      amount: 10_000,
      date: day('2026-10-08'),
      description: 'Operadora Alfa',
      occurrenceKey: 'capture:sintetico-1',
    })

    const result = await matchIncomingTransaction(USER, created.transaction.id, env.deps)

    expect(result).toMatchObject({ applied: true, transactionId: planned.id })
    const october = txnsOf(env).filter((t) => t.date.toISOString().startsWith('2026-10'))
    expect(october).toHaveLength(1)
    expect(october[0]).toMatchObject({
      status: 'CLEARED',
      occurrenceKey: planned.occurrenceKey,
      importHash: 'alias:capture:sintetico-1',
    })
  })
})
