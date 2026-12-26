import { describe, expect, it } from 'vitest'

import { createReconciliationService, runWithPeriodGate } from '@/server/modules/ledger'
import { InMemoryReconciliationRepository } from '@/server/modules/ledger/testing'
import { day, makeCardsEnv } from './test-helpers'

describe('cartao conferido ontem', () => {
  it('pagar hoje, sincronizar e recalcular não falham; promoção por data não recusa', async () => {
    const env = makeCardsEnv({ today: '2026-10-05' })
    const recon = createReconciliationService({
      repo: env.ledgerRepo,
      reconciliations: new InMemoryReconciliationRepository(env.ledgerRepo),
      clock: env.clock,
      uuid: () => 'sintetico-uuid',
    })
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 3000,
      date: day('2026-09-05'),
      description: 'sintetico-compra',
      installmentCount: 3,
    })
    await recon.reconcileAccount(env.ctx, {
      accountId: 'card',
      asOfDate: day('2026-10-04'),
      bankBalance: -1000,
      createAdjustment: true,
    })
    const statement = env.statementsOf('card')[0]!
    const paid = await runWithPeriodGate({}, () =>
      env.svc.payStatement(env.ctx, {
        statementId: statement.id,
        sourceAccountId: 'chk',
        amount: 1000,
        date: day('2026-10-05'),
      }),
    )
    expect(paid.impacts).toEqual([])
    env.setNow('2026-12-20')
    await runWithPeriodGate({}, () => env.svc.syncCardStatuses(env.ctx))
    await runWithPeriodGate({}, () => env.svc.rebuildCardStatements(env.ctx, { accountId: 'card' }))
    env.expectConsistent()
  })
})
