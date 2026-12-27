import { describe, expect, it } from 'vitest'

import { USER, day, makeCardsEnv } from './test-helpers'

describe('vínculo de estorno em cartão (FC2-EX-22)', () => {
  it('ligar e desligar não muda a fatura, o total, o em aberto nem o limite usado', async () => {
    const env = makeCardsEnv()
    const ctx = { userId: USER }
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 9000,
      installmentCount: 1,
      date: day('2026-10-02'),
      description: 'sintetico-loja',
    })
    const charge = [...env.ledgerRepo.txns.values()][0]!
    await env.svc.createImportedRefund(ctx, {
      accountId: 'card',
      kind: 'ADJUSTMENT',
      amount: 4000,
      date: day('2026-10-04'),
      description: 'Estorno - sintetico-loja',
      tags: ['estorno'],
    })
    const back = [...env.ledgerRepo.txns.values()].find((txn) => txn.amount > 0)!
    const statement = env.ledgerRepo.txns.get(back.id)!.statementId
    // Valores, faturas e limite: tudo, menos o próprio vínculo nas linhas.
    const overview = async () =>
      JSON.stringify(await env.svc.getCardOverview(ctx, 'card'), (key, value: unknown) =>
        key === 'refundOfId' || key === 'updatedAt' ? undefined : value,
      )
    const before = await overview()

    await env.ledger.linkRefund(ctx, back.id, charge.id)
    expect(env.ledgerRepo.txns.get(back.id)).toMatchObject({
      refundOfId: charge.id,
      statementId: statement,
      amount: 4000,
    })
    expect(await overview()).toBe(before)
    await env.ledger.unlinkRefund(ctx, back.id)
    expect(await overview()).toBe(before)
  })

  it('estorno de compra soma as partes no teto e não cria as duas formas de vínculo', async () => {
    const env = makeCardsEnv()
    const ctx = { userId: USER }
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 10_000,
      installmentCount: 1,
      date: day('2026-10-02'),
      description: 'sintetico-loja',
    })
    const charge = [...env.ledgerRepo.txns.values()][0]!
    const pix = (
      await env.ledger.createTransaction(ctx, {
        accountId: 'chk',
        kind: 'ADJUSTMENT',
        amount: 6000,
        date: day('2026-10-04'),
        description: 'sintetico-amigo',
        tags: ['estorno', 'pix'],
      })
    ).transaction
    await env.ledger.linkRefund(ctx, pix.id, charge.id)
    const refund = (amount: number) =>
      env.svc.refundCardTransaction(ctx, {
        originalTransactionId: charge.id,
        amount,
        date: day('2026-10-05'),
      })
    await expect(refund(4001)).rejects.toMatchObject({ code: 'REFUND_EXCEEDS_ORIGINAL' })
    const { transaction } = await refund(4000)
    expect(transaction.refundOfId).toBe(charge.id)
    expect(await env.ledger.getRefundLinks(ctx, charge.id)).toMatchObject({
      returnedCents: 10_000,
      remainingCents: 0,
    })
    expect(env.ledgerRepo.txns.get(pix.id)!.refundOfId).toBeNull()
  })
})
