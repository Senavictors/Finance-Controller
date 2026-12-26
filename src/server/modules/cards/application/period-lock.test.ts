import { describe, expect, it } from 'vitest'

import { createReconciliationService, runWithPeriodGate } from '@/server/modules/ledger'
import { InMemoryReconciliationRepository } from '@/server/modules/ledger/testing'

import { day, makeCardsEnv } from './test-helpers'

const CONFERRED = '2026-09-20'
const REFUSED = { code: 'LEDGER_RECONCILED_PERIOD' }

async function setup(accountId: string) {
  const env = makeCardsEnv()
  const recon = createReconciliationService({
    repo: env.ledgerRepo,
    reconciliations: new InMemoryReconciliationRepository(env.ledgerRepo),
    clock: env.clock,
    uuid: () => 'sintetico-uuid',
  })
  const conferir = () =>
    recon.reconcileAccount(env.ctx, {
      accountId,
      asOfDate: day(CONFERRED),
      bankBalance: 0,
      createAdjustment: true,
    })
  await conferir()
  const buy = (date: string, installmentCount = 1) =>
    env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 3000,
      date: day(date),
      description: 'sintetico-compra',
      installmentCount,
    })
  return { ...env, buy }
}

const released = <T>(fn: () => Promise<T>) => runWithPeriodGate({ allowReconciledPeriod: true }, fn)

describe('trava por período em cartões', () => {
  it('compra no período é recusada inteira; só as parcelas efetivadas contam', async () => {
    const env = await setup('card')
    await expect(env.buy('2026-09-15', 3)).rejects.toMatchObject(REFUSED)
    expect(env.txnsOf('card')).toHaveLength(0)
    const { impacts } = await released(() => env.buy('2026-09-15', 3))
    expect(impacts).toMatchObject([{ accountId: 'card', differenceCents: -1000 }])
    await env.buy('2026-09-21')
    env.expectConsistent()
  })

  it('pagamento de fatura checa a conta de origem e o cartão', async () => {
    for (const locked of ['chk', 'card']) {
      const env = await setup(locked)
      await released(() => env.buy('2026-09-05'))
      const statement = env.statementsOf('card')[0]!
      const pay = () =>
        env.svc.payStatement(env.ctx, {
          statementId: statement.id,
          sourceAccountId: 'chk',
          amount: 3000,
          date: day('2026-09-18'),
        })
      await expect(pay()).rejects.toMatchObject(REFUSED)
      const { impacts } = await released(pay)
      expect(impacts.map((item) => item.accountId)).toEqual([locked])
      env.expectConsistent()
    }
  })
})
