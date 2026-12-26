import { describe, expect, it } from 'vitest'

import { createReconciliationService } from './reconciliation-service'
import { asPeriodRoutine, periodAllowed, periodMode, runWithPeriodGate } from './period-gate'
import { InMemoryReconciliationRepository } from '../infra/in-memory-reconciliation-repository'
import { day, makeLedgerEnv } from './test-helpers'

const D = '2026-09-20'
const open = <T>(fn: () => Promise<T>) => runWithPeriodGate({ allowReconciledPeriod: true }, fn)

function setup() {
  const env = makeLedgerEnv()
  const reconciliations = new InMemoryReconciliationRepository(env.repo)
  const recon = createReconciliationService({ ...env.deps, reconciliations })
  const conferir = (accountId = 'acc-a', date = D, bankBalance = 0) =>
    recon.reconcileAccount(env.ctx, {
      accountId,
      asOfDate: day(date),
      bankBalance,
      createAdjustment: true,
    })
  const make = (extra: object = {}) =>
    env.svc.createTransaction(env.ctx, {
      accountId: 'acc-a',
      kind: 'EXPENSE',
      amount: 1000,
      date: day('2026-09-15'),
      description: 'sintetico-gasto',
      ...extra,
    })
  return { ...env, recon, conferir, make }
}

describe('trava por período: cenários adversariais', () => {
  it('transferencia entre duas conferidas e mover de conta', async () => {
    const env = setup()
    await env.conferir('acc-a')
    await env.conferir('acc-b')
    await expect(
      env.svc.createTransfer(env.ctx, {
        sourceAccountId: 'acc-a',
        destinationAccountId: 'acc-b',
        amount: 700,
        date: day('2026-09-15'),
        description: 'sintetico-t',
      }),
    ).rejects.toThrow(D)
    expect(env.repo.txns.size).toBe(0)
    const t = await open(() =>
      env.svc.createTransfer(env.ctx, {
        sourceAccountId: 'acc-a',
        destinationAccountId: 'acc-b',
        amount: 700,
        date: day('2026-09-15'),
        description: 'sintetico-t',
      }),
    )
    expect(Object.fromEntries(t.impacts.map((i) => [i.accountId, i.differenceCents]))).toEqual({
      'acc-a': -700,
      'acc-b': 700,
    })
    const { result } = await open(() => env.make())
    await expect(
      env.svc.updateTransaction(env.ctx, result.transaction.id, { accountId: 'acc-sav' }),
    ).rejects.toThrow(D)
    await expect(
      env.svc.updateTransaction(env.ctx, result.transaction.id, { accountId: 'acc-b' }),
    ).rejects.toThrow(D)
    const moved = await open(() =>
      env.svc.updateTransaction(env.ctx, result.transaction.id, { accountId: 'acc-b' }),
    )
    expect(Object.fromEntries(moved.impacts.map((i) => [i.accountId, i.differenceCents]))).toEqual({
      'acc-a': 1000,
      'acc-b': -1000,
    })
  })

  it('mover data para fora e para dentro do periodo', async () => {
    const env = setup()
    const a = await env.make({ date: day('2026-09-25') })
    await env.conferir()
    await expect(
      env.svc.updateTransaction(env.ctx, a.transaction.id, { date: day('2026-09-19') }),
    ).rejects.toThrow(D)
    await env.svc.updateTransaction(env.ctx, a.transaction.id, { date: day('2026-09-24') })
    const { result } = await open(() => env.make())
    await expect(
      env.svc.updateTransaction(env.ctx, result.transaction.id, { date: day('2026-09-21') }),
    ).rejects.toThrow(D)
  })

  it('conferir repetida: mesma data, posterior, anterior; desfazer volta a anterior', async () => {
    const env = setup()
    await env.conferir()
    await open(() => env.make())
    await env.conferir('acc-a', D, -500)
    await env.conferir('acc-a', '2026-09-28', -500)
    await expect(env.conferir('acc-a', '2026-09-27')).rejects.toMatchObject({
      code: 'RECON_DATE_BEFORE_LAST',
    })
    await expect(env.make({ date: day('2026-09-27') })).rejects.toThrow('2026-09-28')
    await env.recon.undoReconciliation(env.ctx, { accountId: 'acc-a', asOfDate: day('2026-09-28') })
    await env.make({ date: day('2026-09-27') })
    await expect(env.make({ date: day('2026-09-18') })).rejects.toThrow(D)
  })

  it('conta sem conferencia nao muda', async () => {
    const env = setup()
    await env.conferir('acc-b')
    const r = await runWithPeriodGate({}, () => env.make())
    expect(r.impacts).toEqual([])
  })

  it('liberacao nao vaza entre concorrentes; rotina nao fica ligada apos erro', async () => {
    const env = setup()
    await env.conferir()
    const seen: boolean[] = []
    const tick = () => new Promise((r) => setTimeout(r, 5))
    const results = await Promise.allSettled([
      open(async () => {
        await tick()
        seen.push(periodAllowed())
        await tick()
        return env.make()
      }),
      runWithPeriodGate({}, async () => {
        seen.push(periodAllowed())
        await tick()
        await tick()
        await tick()
        return env.make()
      }),
      env.make(),
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'rejected'])
    await expect(
      asPeriodRoutine(async () => {
        throw new Error('sintetico')
      }),
    ).rejects.toThrow()
    expect(periodMode()).toBeUndefined()
    expect(periodAllowed()).toBe(false)
    const mixed = await Promise.allSettled([
      asPeriodRoutine(async () => {
        await tick()
        return env.make()
      }),
      env.make(),
    ])
    expect(mixed.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
  })
})
