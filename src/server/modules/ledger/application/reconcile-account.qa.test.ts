/** QA FC2-F1-04: casos de borda da conferência de saldo. */
import { describe, expect, it } from 'vitest'

import { InMemoryReconciliationRepository } from '../infra/in-memory-reconciliation-repository'
import { createReconciliationService } from './reconciliation-service'
import { day, expectCacheMatchesLedger, makeLedgerEnv } from './test-helpers'

function setup() {
  const env = makeLedgerEnv()
  const reconciliations = new InMemoryReconciliationRepository()
  const recon = createReconciliationService({ ...env.deps, reconciliations })
  const add = async (amount: number, date: string, accountId = 'acc-a') =>
    (
      await env.svc.createTransaction(env.ctx, {
        accountId,
        kind: 'ADJUSTMENT',
        amount,
        date: day(date),
        description: 'Lançamento Exemplo',
      })
    ).transaction
  const commit = async (bankBalance: number, asOfDate: string) => {
    const result = await recon.reconcileAccount(env.ctx, {
      accountId: 'acc-a',
      asOfDate: day(asOfDate),
      bankBalance,
      createAdjustment: true,
    })
    expectCacheMatchesLedger(env.repo)
    return result
  }
  const balanceAt = async (date: string) =>
    (await recon.getBalanceAsOf(env.ctx, 'acc-a', day(date))).balance
  return { env, recon, reconciliations, add, commit, balanceAt }
}

describe('conferência: bordas', () => {
  it('data posterior enxerga o ajuste anterior e não cria outro', async () => {
    const { env, reconciliations, add, commit, balanceAt } = setup()
    await add(100000, '2026-09-10')
    await commit(98500, '2026-09-30')
    await expect(commit(98500, '2026-10-01')).resolves.toMatchObject({
      status: 'MATCHED',
      before: 98500,
      adjustmentTransactionId: null,
    })
    expect(env.repo.txns.size).toBe(2)
    expect(reconciliations.rows.size).toBe(2)
    expect(await balanceAt('2026-09-30')).toBe(98500)
    expect(await balanceAt('2026-10-01')).toBe(98500)
  })

  it('mesma data com outro valor após lançamento novo: um só ajuste, saldo exato', async () => {
    const { env, add, commit, balanceAt } = setup()
    await add(100000, '2026-09-10')
    await commit(98500, '2026-10-01')
    await add(-2000, '2026-10-01')
    await expect(commit(90000, '2026-10-01')).resolves.toMatchObject({
      before: 98000,
      difference: -8000,
      after: 90000,
    })
    expect(await balanceAt('2026-10-01')).toBe(90000)
    expect(env.repo.txns.size).toBe(3)
  })

  it.each([
    ['outra conta', { accountId: 'acc-b' }],
    ['outra data', { date: day('2026-09-20') }],
  ])('ajuste movido para %s: recusa prévia e gravação sem mexer nele', async (_name, patch) => {
    const { env, recon, reconciliations, add, commit } = setup()
    await add(100000, '2026-09-10')
    const first = await commit(98500, '2026-10-01')
    const id = (first as { adjustmentTransactionId: string }).adjustmentTransactionId
    // Conferência anterior à trava (a atual recusa a edição).
    await env.repo.withTransaction((tx) => tx.switchReconciled('user-1', [id], 'RECONCILED'))
    await env.svc.updateTransaction(env.ctx, id, patch)
    const snapshot = () =>
      JSON.stringify([[...env.repo.txns], [...env.repo.balances], [...reconciliations.rows]])
    const moved = snapshot()

    for (const createAdjustment of [false, true]) {
      await expect(
        recon.reconcileAccount(env.ctx, {
          accountId: 'acc-a',
          asOfDate: day('2026-10-01'),
          bankBalance: 100000,
          createAdjustment,
        }),
      ).rejects.toMatchObject({ code: 'RECON_ADJUSTMENT_MOVED', category: 'CONFLICT' })
    }
    expect(snapshot()).toBe(moved)

    // Apagado o ajuste movido, a conferência volta a funcionar.
    await env.svc.deleteTransaction(env.ctx, id)
    await expect(commit(100000, '2026-10-01')).resolves.toMatchObject({ status: 'MATCHED' })
  })
})
