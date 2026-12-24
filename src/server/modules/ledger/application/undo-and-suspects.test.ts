import { describe, expect, it } from 'vitest'

import type { TxnStatus } from '../domain/types'
import { InMemoryReconciliationRepository } from '../infra/in-memory-reconciliation-repository'
import { createReconciliationService } from './reconciliation-service'
import { day, expectCacheMatchesLedger, ledgerErrorCode, makeLedgerEnv } from './test-helpers'

function setup() {
  const env = makeLedgerEnv()
  const reconciliations = new InMemoryReconciliationRepository()
  const recon = createReconciliationService({ ...env.deps, reconciliations })
  const add = async (amount: number, date: string, status: TxnStatus = 'CLEARED') =>
    (
      await env.svc.createTransaction(env.ctx, {
        accountId: 'acc-a',
        kind: 'ADJUSTMENT',
        amount,
        date: day(date),
        status,
        description: 'sintetico-lancamento',
      })
    ).transaction
  const commit = (bankBalance: number, date: string) =>
    recon.reconcileAccount(env.ctx, {
      accountId: 'acc-a',
      asOfDate: day(date),
      bankBalance,
      createAdjustment: true,
    })
  const undo = (date: string) =>
    recon.undoReconciliation(env.ctx, { accountId: 'acc-a', asOfDate: day(date) })
  const statusOf = (id: string) => env.repo.txns.get(id)?.status
  return { env, recon, reconciliations, add, commit, undo, statusOf }
}

describe('trava e desfazer', () => {
  it('conferir trava só os efetivados até a data; valor, data, conta e exclusão são barrados', async () => {
    const { env, add, commit, statusOf } = setup()
    const done = await add(100_000, '2026-09-10')
    const later = await add(-100, '2026-10-02')
    const pending = await add(-200, '2026-09-11', 'PENDING')
    await commit(100_000, '2026-10-01')

    expect([statusOf(done.id), statusOf(later.id), statusOf(pending.id)]).toEqual([
      'RECONCILED',
      'CLEARED',
      'PENDING',
    ])
    for (const patch of [{ amount: 1 }, { date: day('2026-09-09') }, { accountId: 'acc-b' }]) {
      expect(await ledgerErrorCode(() => env.svc.updateTransaction(env.ctx, done.id, patch))).toBe(
        'LEDGER_RECONCILED_LOCKED',
      )
    }
    expect(await ledgerErrorCode(() => env.svc.deleteTransaction(env.ctx, done.id))).toBe(
      'LEDGER_RECONCILED_LOCKED',
    )
    await env.svc.updateTransaction(env.ctx, done.id, {
      description: 'sintetico-novo',
      tags: ['sintetico'],
      categoryId: null,
    })
    expectCacheMatchesLedger(env.repo)
  })

  it('desfazer destrava, apaga o ajuste, marca UNDONE e é idempotente', async () => {
    const { env, reconciliations, add, commit, undo, statusOf } = setup()
    const done = await add(100_000, '2026-09-10')
    await commit(98_500, '2026-10-01')

    await expect(undo('2026-10-01')).resolves.toMatchObject({
      alreadyUndone: false,
      unlockedCount: 2,
      removedAdjustment: { amount: -1_500 },
    })
    expect(statusOf(done.id)).toBe('CLEARED')
    expect(env.repo.txns.size).toBe(1)
    expect([...reconciliations.rows.values()]).toMatchObject([
      { status: 'UNDONE', adjustmentTransactionId: null, reconciledCount: 0 },
    ])
    await expect(undo('2026-10-01')).resolves.toMatchObject({
      alreadyUndone: true,
      unlockedCount: 0,
      removedAdjustment: null,
    })
    expectCacheMatchesLedger(env.repo)
    // Conferir de novo a mesma data cria uma linha nova.
    await commit(98_500, '2026-10-01')
    expect(reconciliations.rows.size).toBe(2)
  })

  it('só a última; a anterior continua travada depois de desfazê-la', async () => {
    const { add, commit, undo, statusOf } = setup()
    const first = await add(100_000, '2026-09-10')
    await commit(100_000, '2026-09-15')
    const second = await add(-500, '2026-09-20')
    await commit(99_500, '2026-10-01')

    expect(await ledgerErrorCode(() => undo('2026-09-15'))).toBe('RECON_NOT_LATEST')
    expect(await ledgerErrorCode(() => undo('2026-09-16'))).toBe('RECON_NOT_FOUND')
    await undo('2026-10-01')
    expect([statusOf(first.id), statusOf(second.id)]).toEqual(['RECONCILED', 'CLEARED'])
  })
})

describe('findSuspects (use-case)', () => {
  it('não reexamina o período já conferido e não grava nada', async () => {
    const { env, recon, add, commit } = setup()
    await add(-1_500, '2026-09-10')
    await commit(-1_500, '2026-09-15')
    const pending = await add(-1_500, '2026-09-20', 'PENDING')
    const snapshot = JSON.stringify([...env.repo.txns])

    const result = await recon.findSuspects(env.ctx, {
      accountId: 'acc-a',
      asOfDate: day('2026-10-01'),
      bankBalance: -3_000,
    })
    expect(result.difference).toBe(-1_500)
    expect(result.suspects.map((s) => [s.kind, s.transactionIds])).toEqual([
      ['EXACT_MATCH_PENDING', [pending.id]],
    ])
    expect(JSON.stringify([...env.repo.txns])).toBe(snapshot)
  })
})
