import { describe, expect, it, vi } from 'vitest'

import { day, makeLedgerEnv, USER } from '@/server/modules/ledger/testing'

import { createLedgerMutations } from './ledger-mutations'

async function setup(refresh = vi.fn(async () => {})) {
  const env = makeLedgerEnv()
  const { transaction } = await env.svc.createTransaction(env.ctx, {
    accountId: 'acc-a',
    kind: 'EXPENSE',
    amount: 500,
    date: day('2026-10-01'),
    description: 'sintetico-compra',
    merchantId: 'sintetico-loja',
  })
  const read = () => env.svc.getTransaction(env.ctx, transaction.id)
  return { env, id: transaction.id, read, refresh, run: createLedgerMutations(env.svc, refresh) }
}

describe('edição e exclusão das tools', () => {
  it('recalcula a memória do estabelecimento na edição e na exclusão', async () => {
    const { id, run, refresh } = await setup()
    await run.update(USER, id, { description: 'sintetico-nova' })
    expect(refresh).toHaveBeenLastCalledWith(USER, 'sintetico-loja')
    await run.remove(USER, id)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('falha no recálculo não desfaz a mutação', async () => {
    const refresh = vi.fn(async () => {
      throw new Error('sintetico-falha')
    })
    const { id, run, read } = await setup(refresh)
    await run.update(USER, id, { notes: 'sintetico-nota' })
    expect((await read()).notes).toBe('sintetico-nota')
  })

  it('não põe a tag reservada e mantém a trava de conciliado', async () => {
    const { id, run, read } = await setup()
    await run.update(USER, id, { tags: ['saldo-inicial', 'pix'] })
    expect((await read()).tags).toEqual(['pix'])
    await run.update(USER, id, { status: 'RECONCILED' })
    await expect(run.update(USER, id, { amount: 900 })).rejects.toThrow('conciliado')
  })
})
