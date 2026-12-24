/**
 * QA 2a rodada de FC2-F1-04 e FC2-F1-11 (dados 100% sintéticos). `it.fails` = defeito
 * reproduzido (menor, pendente de decisão).
 */
import { describe, expect, it } from 'vitest'

import { createReconciliationService } from '@/server/modules/ledger'
import { InMemoryReconciliationRepository } from '@/server/modules/ledger/testing'
import { getStatementCycle } from '../domain/statement-cycle'
import { draftStatement, ensureStatementsInOrder, loadCard } from './shared'
import { day, makeCardsEnv, type CardsEnv } from './test-helpers'

const reconOf = (env: CardsEnv) =>
  createReconciliationService({
    repo: env.ledgerRepo,
    clock: env.clock,
    uuid: env.deps.uuid,
    reconciliations: new InMemoryReconciliationRepository(),
  })

const AS_OF = day('2026-10-05')

describe('F1-04: cartão com ajuste e compra que depois compensa', () => {
  it('saldo na data segue igual ao informado e repetir não muda nada', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 38_000,
      date: AS_OF,
      description: 'Compra sintetica',
    })
    const recon = reconOf(env)
    const input = {
      accountId: 'card',
      asOfDate: AS_OF,
      bankBalance: -40_000,
      createAdjustment: true,
    }

    await expect(recon.reconcileAccount(env.ctx, input)).resolves.toMatchObject({
      before: -38_000,
      difference: -2_000,
      after: -40_000,
    })

    env.setNow('2026-10-12')
    await env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })
    expect(env.txnsOf('card').map((t) => t.status)).toEqual(['CLEARED', 'CLEARED'])

    await expect(recon.getBalanceAsOf(env.ctx, 'card', AS_OF)).resolves.toMatchObject({
      balance: -40_000,
    })
    await expect(recon.reconcileAccount(env.ctx, input)).resolves.toMatchObject({
      difference: -2_000,
      unchanged: true,
    })
  })
})

describe('F1-04: ajuste de conta corrente mudado para PENDING e diferença zero', () => {
  async function scenario() {
    const env = makeCardsEnv()
    await env.fund('chk', 100_000)
    const recon = reconOf(env)
    const base = { accountId: 'chk', asOfDate: AS_OF }
    const first = await recon.reconcileAccount(env.ctx, {
      ...base,
      bankBalance: 98_500,
      createAdjustment: true,
    })
    const id = (first as { adjustmentTransactionId: string }).adjustmentTransactionId
    await env.ledger.updateTransaction(env.ctx, id, { status: 'PENDING' })
    const again = { ...base, bankBalance: 100_000 }
    return { env, recon, id, again }
  }

  it('hoje: o lançamento é apagado e o saldo atual da conta muda', async () => {
    const { env, recon, id, again } = await scenario()
    expect((await env.ledger.getAccountPosition(env.ctx, 'chk')).current).toBe(98_500)

    await recon.reconcileAccount(env.ctx, { ...again, createAdjustment: true })

    expect(env.txnsOf('chk').some((t) => t.id === id)).toBe(false)
    expect((await env.ledger.getAccountPosition(env.ctx, 'chk')).current).toBe(100_000)
  })

  it.fails('a prévia deveria avisar que há um ajuste que será apagado', async () => {
    const { recon, env, again } = await scenario()
    const preview = await recon.reconcileAccount(env.ctx, again)
    expect(preview).toMatchObject({ existingAdjustment: { amount: -1_500 } })
  })
})

describe('F1-11: início de ciclo deslocado', () => {
  it('lançamento no dia "sem dono" vai para a fatura do ciclo da data (vínculo por chave)', async () => {
    const env = makeCardsEnv({ today: '2026-10-05' })
    const buy = (date: string) =>
      env.svc.createCardPurchase(env.ctx, {
        accountId: 'card',
        amount: 1_000,
        date: day(date),
        description: 'Compra sintetica',
      })
    await buy('2026-10-05') // 10/17: fatura 2026-10 começa em 11/09
    Object.assign(env.cardsRepo.accounts.get('card')!, { closingDay: 10, dueDay: 5 })

    const key = getStatementCycle({
      purchaseDate: day('2026-09-11'),
      closingDay: 10,
      dueDay: 5,
    }).statementKey
    expect(key).toBe('2026-11')
    await buy('2026-09-11')

    const statement = env.statementByKey('card', key)
    expect(statement.periodStart).toEqual(day('2026-09-12'))
    expect(env.txnsOf('card').filter((t) => t.statementId === statement.id)).toHaveLength(1)
    env.expectConsistent()
  })

  it('duas faturas novas do mesmo lote com o mesmo início não colidem', async () => {
    const env = makeCardsEnv()
    const rows = await env.ledger.runInTransaction(env.ctx, async (uow) => {
      const card = await loadCard(env.deps, env.ctx, 'card', uow.tx)
      const cycle = getStatementCycle({ purchaseDate: AS_OF, closingDay: 10, dueDay: 17 })
      const drafts = ['2026-10', '2026-11'].map((statementKey) =>
        draftStatement(env.ctx, card, { ...cycle, statementKey }, env.deps.uuid()),
      )
      return ensureStatementsInOrder(env.deps, uow, env.ctx, drafts)
    })
    expect([...rows.values()].map((r) => r.periodStart)).toEqual([
      day('2026-09-11'),
      day('2026-09-12'),
    ])
  })
})
