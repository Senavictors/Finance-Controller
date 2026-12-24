import { describe, expect, it, vi } from 'vitest'

import { InMemoryReconciliationRepository } from '../infra/in-memory-reconciliation-repository'
import type { TxnStatus } from '../domain/types'
import { createReconciliationService } from './reconciliation-service'
import { USER, day, expectCacheMatchesLedger, ledgerErrorCode, makeLedgerEnv } from './test-helpers'

const AS_OF = day('2026-10-01')

function makeEnv() {
  const env = makeLedgerEnv()
  const reconciliations = new InMemoryReconciliationRepository()
  const recon = createReconciliationService({ ...env.deps, reconciliations })

  async function add(
    amount: number,
    date = '2026-09-10',
    status: TxnStatus = 'CLEARED',
    accountId = 'acc-a',
  ) {
    const { transaction } = await env.svc.createTransaction(env.ctx, {
      accountId,
      kind: 'ADJUSTMENT',
      amount,
      date: day(date),
      status,
      description: 'Lançamento Exemplo',
    })
    return transaction
  }

  const preview = (bankBalance: number, asOfDate = AS_OF, accountId = 'acc-a') =>
    recon.reconcileAccount(env.ctx, { accountId, asOfDate, bankBalance })
  const commit = async (
    bankBalance: number,
    opts: { asOfDate?: Date; accountId?: string; note?: string } = {},
  ) => {
    const result = await recon.reconcileAccount(env.ctx, {
      accountId: opts.accountId ?? 'acc-a',
      asOfDate: opts.asOfDate ?? AS_OF,
      bankBalance,
      note: opts.note,
      createAdjustment: true,
    })
    expectCacheMatchesLedger(env.repo)
    if (!('unchanged' in result)) throw new Error('esperava o resultado da conferência')
    return result
  }
  const adjustments = () =>
    [...env.repo.txns.values()].filter((t) => t.occurrenceKey?.startsWith('reconciliation:'))

  return { ...env, reconciliations, recon, add, preview, commit, adjustments }
}

describe('getBalanceAsOf', () => {
  it('soma compensados até a data; PENDING e PLANNED ficam à parte', async () => {
    const env = makeEnv()
    await env.add(100000)
    await env.add(-20000, '2026-10-01')
    await env.add(5000, '2026-10-02') // depois da data
    await env.add(-1500, '2026-09-20', 'PENDING')
    await env.add(-700, '2026-09-25', 'PLANNED')

    await expect(env.recon.getBalanceAsOf(env.ctx, 'acc-a', AS_OF)).resolves.toMatchObject({
      balance: 80000,
      pendingUntilDate: -2200,
    })
  })

  it('conta de outro usuário: não encontrada', async () => {
    const env = makeEnv()
    expect(await ledgerErrorCode(() => env.recon.getBalanceAsOf(env.ctx, 'acc-other', AS_OF))).toBe(
      'LEDGER_ACCOUNT_NOT_FOUND',
    )
  })
})

describe('prévia', () => {
  it('MATCHED e MISMATCH não alteram nada', async () => {
    const env = makeEnv()
    await env.add(100000)
    const snapshot = () =>
      JSON.stringify([[...env.repo.txns], [...env.repo.balances], [...env.reconciliations.rows]])
    const untouched = snapshot()

    await expect(env.preview(100000)).resolves.toMatchObject({
      status: 'MATCHED',
      before: 100000,
      current: 100000,
      difference: 0,
      existingAdjustment: null,
    })
    await expect(env.preview(98500)).resolves.toMatchObject({
      status: 'MISMATCH',
      difference: -1500,
    })
    expect(snapshot()).toBe(untouched)
  })
})

describe('registrar', () => {
  it('sem diferença: grava MATCHED sem lançamento', async () => {
    const env = makeEnv()
    await env.add(100000)
    const result = await env.commit(100000)
    expect(result).toMatchObject({
      status: 'MATCHED',
      before: 100000,
      after: 100000,
      difference: 0,
      adjustmentTransactionId: null,
      unchanged: false,
    })
    expect(env.repo.txns.size).toBe(1)
    expect([...env.reconciliations.rows.values()]).toMatchObject([{ status: 'MATCHED' }])
  })

  it.each([
    ['positivo', 112000, 12000],
    ['negativo', 98500, -1500],
  ])('ajuste %s', async (_name, bank, difference) => {
    const env = makeEnv()
    await env.add(100000)
    const result = await env.commit(bank, { note: 'Conferência Exemplo' })

    expect(result).toMatchObject({
      status: 'ADJUSTED',
      before: 100000,
      after: bank,
      difference,
      unchanged: false,
    })
    expect(env.adjustments()).toMatchObject([
      {
        id: result.adjustmentTransactionId,
        kind: 'ADJUSTMENT',
        amount: difference,
        date: AS_OF,
        status: 'RECONCILED',
        source: 'MANUAL',
        review: 'NEEDS_REVIEW',
        description: 'Ajuste de conciliação',
        notes: 'Conferência Exemplo',
        excludeFromBudget: true,
        occurrenceKey: 'reconciliation:acc-a:2026-10-01',
      },
    ])
    await expect(env.recon.getBalanceAsOf(env.ctx, 'acc-a', AS_OF)).resolves.toMatchObject({
      balance: bank,
    })
    expect([...env.reconciliations.rows.values()]).toMatchObject([
      { status: 'ADJUSTED', ledgerBalance: 100000, bankBalance: bank, difference },
    ])
  })

  it('repetir o mesmo valor não grava nada e devolve o mesmo resultado', async () => {
    const env = makeEnv()
    await env.add(100000)
    const first = await env.commit(98500, { note: 'Nota Exemplo' })
    const events = env.events.length
    const second = await env.commit(98500)

    expect(second).toEqual({ ...first, unchanged: true })
    expect(env.adjustments()).toHaveLength(1)
    expect(env.reconciliations.rows.size).toBe(1)
    expect(env.events).toHaveLength(events)
  })

  it('repetir com outro valor atualiza o mesmo ajuste e a mesma linha', async () => {
    const env = makeEnv()
    await env.add(100000)
    const first = await env.commit(98500)

    await expect(env.preview(101000)).resolves.toMatchObject({
      before: 100000,
      current: 98500,
      difference: 1000,
      existingAdjustment: { amount: -1500 },
    })
    const second = await env.commit(101000)

    expect(second).toMatchObject({
      before: 100000,
      after: 101000,
      difference: 1000,
      adjustmentTransactionId: first.adjustmentTransactionId,
      reconciliationId: first.reconciliationId,
      unchanged: false,
    })
    expect(env.adjustments()).toMatchObject([{ amount: 1000 }])
    expect(env.reconciliations.rows.size).toBe(1)
  })

  it('diferença que volta a zero apaga o ajuste', async () => {
    const env = makeEnv()
    await env.add(100000)
    const first = await env.commit(98500)
    const second = await env.commit(100000)

    expect(second).toMatchObject({
      status: 'MATCHED',
      difference: 0,
      after: 100000,
      adjustmentTransactionId: null,
      reconciliationId: first.reconciliationId,
    })
    expect(env.adjustments()).toEqual([])
    expect([...env.reconciliations.rows.values()]).toMatchObject([
      { status: 'MATCHED', adjustmentTransactionId: null },
    ])
  })

  it('lançamento novo antes da data faz o ajuste ser recalculado', async () => {
    const env = makeEnv()
    await env.add(100000)
    await env.commit(98500)
    await env.add(-500)
    const result = await env.commit(98500)
    expect(result).toMatchObject({ before: 99500, difference: -1000, unchanged: false })
  })

  it('ajuste que o usuário apagou é recriado na mesma conferência', async () => {
    const env = makeEnv()
    await env.add(100000)
    const first = await env.commit(98500)
    // Só acontece com conferência anterior à trava: a atual recusa a exclusão.
    await env.repo.withTransaction((tx) =>
      tx.switchReconciled(USER, [first.adjustmentTransactionId!], 'RECONCILED'),
    )
    await env.svc.deleteTransaction(env.ctx, first.adjustmentTransactionId!)
    const second = await env.commit(98500)
    expect(second.reconciliationId).toBe(first.reconciliationId)
    expect(env.adjustments()).toHaveLength(1)
  })

  it('PENDING e PLANNED não entram no saldo e continuam como estão', async () => {
    const env = makeEnv()
    await env.add(100000)
    const pending = await env.add(-1500, '2026-09-20', 'PENDING')
    const planned = await env.add(-700, '2026-09-25', 'PLANNED')
    const result = await env.commit(98500)
    expect(result).toMatchObject({ before: 100000, difference: -1500 })
    expect(env.repo.txns.get(pending.id)?.status).toBe('PENDING')
    expect(env.repo.txns.get(planned.id)?.status).toBe('PLANNED')
  })

  it('cartão: dívida negativa', async () => {
    const env = makeEnv()
    await env.add(-30000, '2026-09-10', 'CLEARED', 'acc-card')
    const result = await env.commit(-45000, { accountId: 'acc-card' })
    expect(result).toMatchObject({ before: -30000, difference: -15000, after: -45000 })
  })

  it('falha ao gravar a conferência desfaz o ajuste', async () => {
    const env = makeEnv()
    await env.add(100000)
    vi.spyOn(env.reconciliations, 'insert').mockRejectedValueOnce(new Error('falha injetada'))
    await expect(env.commit(98500)).rejects.toThrow('falha injetada')
    expect(env.adjustments()).toEqual([])
    expectCacheMatchesLedger(env.repo)
    expect(env.repo.balances.get('acc-a')?.balanceCleared).toBe(100000)
  })

  it.each([
    ['mesma data', '2026-10-01', '2026-10-01'],
    ['datas diferentes', '2026-09-30', '2026-10-01'],
  ])('chamadas simultâneas (%s) não duplicam ajuste', async (_name, a, b) => {
    const env = makeEnv()
    await env.add(100000)
    await Promise.all([
      env.commit(98500, { asOfDate: day(a) }),
      env.commit(98500, { asOfDate: day(b) }),
    ])
    expect(env.adjustments()).toHaveLength(1)
    expect(env.repo.balances.get('acc-a')?.balanceCleared).toBe(98500)
  })
})

describe('recusas', () => {
  it.each([true, false])('data futura (createAdjustment=%s)', async (createAdjustment) => {
    const env = makeEnv()
    const code = await ledgerErrorCode(() =>
      env.recon.reconcileAccount(env.ctx, {
        accountId: 'acc-a',
        asOfDate: day('2026-10-06'),
        bankBalance: 0,
        createAdjustment,
      }),
    )
    expect(code).toBe('RECON_DATE_IN_FUTURE')
  })

  it('data anterior à última conferência da conta', async () => {
    const env = makeEnv()
    await env.add(100000)
    await env.commit(100000)
    expect(await ledgerErrorCode(() => env.preview(100000, day('2026-09-30')))).toBe(
      'RECON_DATE_BEFORE_LAST',
    )
    expect(await ledgerErrorCode(() => env.commit(100000, { asOfDate: day('2026-09-30') }))).toBe(
      'RECON_DATE_BEFORE_LAST',
    )
    // A trava é por conta.
    await env.commit(0, { accountId: 'acc-b', asOfDate: day('2026-09-30') })
  })

  it('conferência desfeita não trava a data', async () => {
    const env = makeEnv()
    await env.commit(0)
    const [row] = await env.reconciliations.listByAccount(USER, 'acc-a')
    await env.reconciliations.update(USER, row!.id, { status: 'UNDONE' })
    await env.commit(0, { asOfDate: day('2026-09-30') })
  })

  it.each([
    ['acc-old', 'LEDGER_ACCOUNT_ARCHIVED'],
    ['acc-other', 'LEDGER_ACCOUNT_NOT_FOUND'],
    ['inexistente', 'LEDGER_ACCOUNT_NOT_FOUND'],
  ])('conta %s: %s, sem gravar nada', async (accountId, code) => {
    const env = makeEnv()
    expect(await ledgerErrorCode(() => env.preview(1000, AS_OF, accountId))).toBe(code)
    expect(await ledgerErrorCode(() => env.commit(1000, { accountId }))).toBe(code)
    expect(env.repo.txns.size).toBe(0)
    expect(env.repo.balances.size).toBe(0)
    expect(env.reconciliations.rows.size).toBe(0)
  })
})

describe('listReconciliations', () => {
  it('mais recente primeiro; conta alheia não é encontrada', async () => {
    const env = makeEnv()
    await env.add(100000)
    await env.commit(100000, { asOfDate: day('2026-09-15') })
    await env.commit(98500)
    const rows = await env.recon.listReconciliations(env.ctx, 'acc-a')
    expect(rows.map((r) => [r.asOfDate, r.status])).toEqual([
      [AS_OF, 'ADJUSTED'],
      [day('2026-09-15'), 'MATCHED'],
    ])
    expect(await ledgerErrorCode(() => env.recon.listReconciliations(env.ctx, 'acc-other'))).toBe(
      'LEDGER_ACCOUNT_NOT_FOUND',
    )
  })
})
