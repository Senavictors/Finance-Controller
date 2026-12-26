import { describe, expect, it } from 'vitest'

import { runWithPeriodGate, asPeriodRoutine } from './period-gate'
import { createReconciliationService } from './reconciliation-service'
import { InMemoryReconciliationRepository } from '../infra/in-memory-reconciliation-repository'
import { day, expectCacheMatchesLedger, makeLedgerEnv } from './test-helpers'
import type { CreateTransactionInput } from './create-transaction'

const CONFERRED = '2026-09-20'

async function setup(accounts: string[] = ['acc-a']) {
  const env = makeLedgerEnv()
  const recon = createReconciliationService({
    ...env.deps,
    reconciliations: new InMemoryReconciliationRepository(env.repo),
  })
  const conferir = (accountId: string, date = CONFERRED, bankBalance = 0) =>
    recon.reconcileAccount(env.ctx, {
      accountId,
      asOfDate: day(date),
      bankBalance,
      createAdjustment: true,
    })
  for (const accountId of accounts) await conferir(accountId)
  const expense = (date: string, extra: Partial<CreateTransactionInput> = {}) =>
    env.svc.createTransaction(env.ctx, {
      accountId: 'acc-a',
      kind: 'EXPENSE',
      amount: 1000,
      date: day(date),
      description: 'sintetico-gasto',
      ...extra,
    })
  return { ...env, recon, conferir, expense }
}

const released = <T>(fn: () => Promise<T>) => runWithPeriodGate({ allowReconciledPeriod: true }, fn)

const REFUSED = { code: 'LEDGER_RECONCILED_PERIOD' }

describe('trava por período conferido', () => {
  it('recusa antes e no dia da conferência, aceita depois; pendente não muda a conta comum', async () => {
    const env = await setup()
    await expect(env.expense('2026-09-15')).rejects.toThrow(CONFERRED)
    await expect(env.expense('2026-09-20')).rejects.toMatchObject(REFUSED)
    await env.expense('2026-09-15', { status: 'PENDING' })
    await env.expense('2026-09-21')
    await env.expense('2026-09-15', { status: 'PLANNED' })
    expect(env.repo.txnsOf('acc-a')).toHaveLength(3)
    expectCacheMatchesLedger(env.repo)
  })

  it('segue a soma da conferência: pendente só no cartão; previsto nunca', async () => {
    for (const [type, pendingCounts] of [
      ['CHECKING', false],
      ['CREDIT_CARD', true],
    ] as const) {
      const env = await setup()
      env.repo.accounts.get('acc-a')!.type = type
      await env.expense('2026-09-15', { status: 'PLANNED' })
      const pending = env.expense('2026-09-15', { status: 'PENDING' })
      if (pendingCounts) await expect(pending).rejects.toMatchObject(REFUSED)
      else {
        const { id } = (await pending).transaction
        const to = (status: 'CLEARED' | 'PENDING') =>
          env.svc.changeTransactionStatus(env.ctx, id, status)
        await expect(to('CLEARED')).rejects.toMatchObject(REFUSED)
        await released(() => to('CLEARED'))
        await expect(to('PENDING')).rejects.toMatchObject(REFUSED)
        // Pendente não muda o saldo: valor, data e exclusão livres.
        await released(() => to('PENDING'))
        await env.svc.updateTransaction(env.ctx, id, { amount: 2000, date: day('2026-09-25') })
        await env.svc.updateTransaction(env.ctx, id, { date: day('2026-09-10') })
        await env.svc.deleteTransaction(env.ctx, id)
      }
      expectCacheMatchesLedger(env.repo)
    }
  })

  it('tarifa, juros, ajuste e entrada também são recusados', async () => {
    const env = await setup()
    for (const kind of ['FEE', 'INTEREST', 'ADJUSTMENT', 'INCOME'] as const) {
      await expect(env.expense('2026-09-15', { kind })).rejects.toMatchObject(REFUSED)
    }
    expect(env.repo.txnsOf('acc-a')).toHaveLength(0)
  })

  it('com a liberação grava e informa a diferença', async () => {
    const env = await setup()
    const { impacts } = await released(() => env.expense('2026-09-15'))
    expect(impacts).toEqual([
      {
        accountId: 'acc-a',
        accountName: null,
        reconciledUntil: CONFERRED,
        differenceCents: -1000,
      },
    ])
    expect(env.repo.txnsOf('acc-a')).toHaveLength(1)
  })

  it('transferência checa cada conta e diz qual', async () => {
    for (const locked of ['acc-a', 'acc-b']) {
      const env = await setup([locked])
      env.repo.accounts.get(locked)!.name = `sintetico-${locked}`
      const transfer = () =>
        env.svc.createTransfer(env.ctx, {
          sourceAccountId: 'acc-a',
          destinationAccountId: 'acc-b',
          amount: 500,
          date: day('2026-09-15'),
          description: 'sintetico-transferencia',
        })
      await expect(transfer()).rejects.toThrow(`"sintetico-${locked}" foi conferida`)
      expect(env.repo.txns.size).toBe(0)
      const { impacts } = await released(transfer)
      expect(impacts.map((item) => item.accountId)).toEqual([locked])
    }
  })

  it('mover para dentro ou para fora é recusado; rótulos e datas dentro do período, não', async () => {
    const env = await setup()
    const outside = (await env.expense('2026-09-25')).transaction
    const inside = (await released(() => env.expense('2026-09-15'))).result.transaction
    const update = (id: string, patch: object) => env.svc.updateTransaction(env.ctx, id, patch)

    await expect(update(outside.id, { date: day('2026-09-10') })).rejects.toMatchObject(REFUSED)
    await expect(update(inside.id, { date: day('2026-09-25') })).rejects.toMatchObject(REFUSED)
    await expect(update(inside.id, { amount: 2000 })).rejects.toMatchObject(REFUSED)
    await expect(update(inside.id, { status: 'PLANNED' })).rejects.toMatchObject(REFUSED)
    await expect(update(inside.id, { accountId: 'acc-b' })).rejects.toMatchObject(REFUSED)
    await expect(env.svc.deleteTransaction(env.ctx, inside.id)).rejects.toMatchObject(REFUSED)
    await update(inside.id, { notes: 'sintetico-nota', tags: ['pix'], description: 'sintetico-x' })
    await update(inside.id, { date: day('2026-09-12') })
    await released(() => update(outside.id, { date: day('2026-09-10') }))
    expectCacheMatchesLedger(env.repo)
  })

  it('efetivar um previsto do período é recusado', async () => {
    const env = await setup()
    const planned = (await env.expense('2026-09-15', { status: 'PLANNED' })).transaction
    await expect(
      env.svc.changeTransactionStatus(env.ctx, planned.id, 'CLEARED'),
    ).rejects.toMatchObject(REFUSED)
    expect(env.repo.txns.get(planned.id)!.status).toBe('PLANNED')
  })

  it('unit of work confere o efeito líquido: apagar e recriar igual passa', async () => {
    const env = await setup()
    const inside = (await released(() => env.expense('2026-09-15'))).result.transaction
    await env.svc.runInTransaction(env.ctx, async (uow) => {
      await uow.deleteTransaction(inside.id)
      await uow.createTransaction({
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 1000,
        date: day('2026-09-15'),
        description: 'sintetico-recriado',
      })
    })
    const [recreated] = env.repo.txnsOf('acc-a')
    await expect(
      env.svc.runInTransaction(env.ctx, (uow) => uow.deleteTransaction(recreated!.id)),
    ).rejects.toMatchObject(REFUSED)
    expect(env.repo.txnsOf('acc-a')).toHaveLength(1)
    expectCacheMatchesLedger(env.repo)
  })

  it('rotina não é recusada e informa o que mudou', async () => {
    const env = await setup()
    const { impacts } = await runWithPeriodGate({}, () =>
      asPeriodRoutine(() => env.expense('2026-09-15')),
    )
    expect(impacts).toMatchObject([{ differenceCents: -1000 }])
  })

  it('conferir de novo funciona e desfazer libera até a conferência anterior', async () => {
    const env = await setup()
    await env.conferir('acc-a', CONFERRED, 700)
    await env.conferir('acc-a', CONFERRED, 900)
    await env.conferir('acc-a', '2026-09-30', 900)
    await env.conferir('acc-a', '2026-10-02', 1200)
    await env.recon.undoReconciliation(env.ctx, {
      accountId: 'acc-a',
      asOfDate: day('2026-10-02'),
    })
    await expect(env.expense('2026-09-25')).rejects.toThrow('2026-09-30')
    await env.recon.undoReconciliation(env.ctx, {
      accountId: 'acc-a',
      asOfDate: day('2026-09-30'),
    })
    await env.expense('2026-09-25')
    await expect(env.expense('2026-09-15')).rejects.toMatchObject(REFUSED)
    await env.recon.undoReconciliation(env.ctx, { accountId: 'acc-a', asOfDate: day(CONFERRED) })
    await env.expense('2026-09-15')
    expectCacheMatchesLedger(env.repo)
  })
})
