/** Estado de revisão e adiamento no ledger em memória. Dados sintéticos. */
import { describe, expect, it } from 'vitest'

import { OTHER_USER, day, ledgerErrorCode, makeLedgerEnv } from './test-helpers'

async function setup() {
  const env = makeLedgerEnv()
  const { transaction } = await env.svc.createTransaction(env.ctx, {
    accountId: 'acc-a',
    kind: 'EXPENSE',
    amount: 1500,
    date: day('2026-10-01'),
    description: 'sintetico revisao',
    review: 'NEEDS_REVIEW',
  })
  return { env, id: transaction.id }
}

describe('setReviewState', () => {
  it('adia, filtra por revisão e cancela o adiamento ao revisar', async () => {
    const { env, id } = await setup()
    await env.svc.setReviewState(env.ctx, id, { snoozedUntil: day('2026-10-09') })
    expect(await env.svc.listReviewSnoozes(env.ctx)).toEqual(new Map([[id, day('2026-10-09')]]))
    const pending = () => env.svc.listTransactions(env.ctx, { review: 'NEEDS_REVIEW' })
    expect((await pending()).items).toHaveLength(1)

    const done = await env.svc.setReviewState(env.ctx, id, { review: 'REVIEWED' })
    expect(done.review).toBe('REVIEWED')
    expect((await pending()).items).toEqual([])
    await env.svc.setReviewState(env.ctx, id, { review: 'NEEDS_REVIEW' })
    expect(await env.svc.listReviewSnoozes(env.ctx)).toEqual(new Map())
  })

  it('vale para lançamento conciliado, sem mudar o status', async () => {
    const { env, id } = await setup()
    env.repo.txns.get(id)!.status = 'RECONCILED'
    const done = await env.svc.setReviewState(env.ctx, id, { review: 'REVIEWED' })
    expect(done).toMatchObject({ review: 'REVIEWED', status: 'RECONCILED' })
  })

  it('recusa outro dono e patch vazio; desfaz junto com a unit of work', async () => {
    const { env, id } = await setup()
    expect(
      await ledgerErrorCode(() =>
        env.svc.setReviewState({ userId: OTHER_USER }, id, { review: 'REVIEWED' }),
      ),
    ).toBe('LEDGER_TXN_NOT_FOUND')
    expect(await ledgerErrorCode(() => env.svc.setReviewState(env.ctx, id, {}))).toBe(
      'LEDGER_EMPTY_PATCH',
    )
    await expect(
      env.svc.runInTransaction(env.ctx, async (uow) => {
        await uow.setReviewState(id, { review: 'REVIEWED' })
        throw new Error('sintetico-falha')
      }),
    ).rejects.toThrow('sintetico-falha')
    expect(env.repo.txns.get(id)!.review).toBe('NEEDS_REVIEW')
  })
})
