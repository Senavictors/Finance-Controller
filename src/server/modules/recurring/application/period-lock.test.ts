import { describe, expect, it } from 'vitest'

import { createReconciliationService, runWithPeriodGate } from '@/server/modules/ledger'
import { InMemoryReconciliationRepository } from '@/server/modules/ledger/testing'

import { createSeries } from './create-series'
import { matchIncomingTransaction } from './match-incoming-transaction'
import { runDailyJob } from './run-daily-job'
import { bill, day, makeRecurringEnv, txnsOf, USER } from './test-helpers'

async function setup() {
  const env = makeRecurringEnv('2026-10-05T12:00:00.000Z')
  const recon = createReconciliationService({
    ...env.ledger.deps,
    clock: () => env.clock.now,
    reconciliations: new InMemoryReconciliationRepository(env.ledger.repo),
  })
  const conferir = (date: string) =>
    recon.reconcileAccount(env.ledger.ctx, {
      accountId: 'acc-a',
      asOfDate: day(date),
      bankBalance: 0,
      createAdjustment: true,
    })
  return { ...env, conferir }
}

describe('trava por período nas rotinas de recorrência', () => {
  it('a confirmação automática não falha e informa o saldo conferido que mudou', async () => {
    const env = await setup()
    await createSeries(USER, bill({ autoConfirm: true }), env.deps)
    env.clock.now = new Date('2026-10-12T12:00:00.000Z')
    await env.conferir('2026-10-10')

    const result = await runDailyJob(env.deps)

    expect(result).toMatchObject({ failed: 0, confirmed: 1 })
    expect(result.periodoConferido).toMatchObject([
      { accountId: 'acc-a', reconciledUntil: '2026-10-10', differenceCents: -10_000 },
    ])
  })

  it('o matching confirma o previsto do período sem falhar', async () => {
    const env = await setup()
    await createSeries(USER, bill(), env.deps)
    env.clock.now = new Date('2026-10-12T12:00:00.000Z')
    await env.conferir('2026-10-10')
    // Entrou no período com a liberação do dono; o matching não pode falhar depois.
    const { result: real } = await runWithPeriodGate({ allowReconciledPeriod: true }, () =>
      env.ledger.svc.createTransaction(env.ledger.ctx, {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 10_000,
        date: day('2026-10-08'),
        description: 'Operadora Alfa',
      }),
    )

    const outcome = await matchIncomingTransaction(USER, real.transaction.id, env.deps)

    expect(outcome.applied).toBe(true)
    const settled = txnsOf(env).filter((t) => t.status === 'CLEARED' && t.kind === 'EXPENSE')
    expect(settled).toMatchObject([{ date: day('2026-10-08'), amount: -10_000 }])
  })
})
