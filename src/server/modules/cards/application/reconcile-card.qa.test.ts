/**
 * QA FC2-F1-04: conferência de saldo de cartão com compras ainda `PENDING` (fatura aberta).
 */
import { describe, expect, it } from 'vitest'

import { createReconciliationService } from '@/server/modules/ledger'
import { InMemoryReconciliationRepository } from '@/server/modules/ledger/testing'
import { day, makeCardsEnv } from './test-helpers'

async function cardWithOpenPurchase() {
  const env = makeCardsEnv()
  await env.svc.createCardPurchase(env.ctx, {
    accountId: 'card',
    amount: 38_000,
    date: day('2026-10-05'),
    description: 'Compra sintetica',
  })
  const recon = createReconciliationService({
    repo: env.ledgerRepo,
    clock: env.clock,
    uuid: env.deps.uuid,
    reconciliations: new InMemoryReconciliationRepository(),
  })
  const conferir = (date: string) =>
    recon.reconcileAccount(env.ctx, {
      accountId: 'card',
      asOfDate: day(date),
      bankBalance: -38_000,
      createAdjustment: true,
    })
  const debt = () =>
    env.txnsOf('card').reduce((sum, txn) => sum + (txn.status === 'PLANNED' ? 0 : txn.amount), 0)
  return { env, conferir, debt }
}

describe('conferência de cartão x compras pendentes', () => {
  it('a compra da fatura aberta nasce PENDING', async () => {
    const { env, debt } = await cardWithOpenPurchase()
    expect(env.txnsOf('card')).toMatchObject([{ amount: -38_000, status: 'PENDING' }])
    expect(debt()).toBe(-38_000)
  })

  it('valor devido igual ao do app (com pendentes) não gera ajuste', async () => {
    const { conferir, debt } = await cardWithOpenPurchase()
    await conferir('2026-10-05')
    expect(debt()).toBe(-38_000)
  })

  it('depois de a fatura fechar, a compra não é contada duas vezes', async () => {
    const { env, conferir, debt } = await cardWithOpenPurchase()
    await conferir('2026-10-05')
    env.setNow('2026-10-12')
    await env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })
    expect(debt()).toBe(-38_000)
  })

  it('fatura já fechada sem sync (compra segue PENDING) não duplica a dívida', async () => {
    const { env, conferir, debt } = await cardWithOpenPurchase()
    env.setNow('2026-10-12') // nenhuma tela chama o sync; o status continua PENDING
    await conferir('2026-10-12')
    expect(debt()).toBe(-38_000)
  })
})

describe('conferência de cartão: parcelas', () => {
  it('a parcela do mês conta como pendente; as futuras ficam fora', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 30_000,
      installmentCount: 3,
      date: day('2026-10-05'),
      description: 'Compra parcelada sintetica',
    })
    const recon = createReconciliationService({
      repo: env.ledgerRepo,
      clock: env.clock,
      uuid: env.deps.uuid,
      reconciliations: new InMemoryReconciliationRepository(),
    })

    await expect(recon.getBalanceAsOf(env.ctx, 'card', day('2026-10-05'))).resolves.toMatchObject({
      balance: -10_000,
      pendingUntilDate: 0,
    })
    await expect(
      recon.reconcileAccount(env.ctx, {
        accountId: 'card',
        asOfDate: day('2026-10-05'),
        bankBalance: -10_000,
      }),
    ).resolves.toMatchObject({ status: 'MATCHED', before: -10_000, current: -10_000 })
  })
})
