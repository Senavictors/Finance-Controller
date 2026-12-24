import { describe, expect, it } from 'vitest'
import { cachedBuckets, expectCacheMatchesLedger } from '@/server/modules/ledger/testing'
import { applyMatch } from './apply-match'
import { confirmPlanned } from './confirm-planned'
import { createSeries } from './create-series'
import { listOutstanding } from './list-outstanding'
import { matchIncomingTransaction } from './match-incoming-transaction'
import { runDailyJob } from './run-daily-job'
import {
  bill,
  day,
  makeRecurringEnv,
  OTHER_USER,
  txnsOf,
  USER,
  type RecurringEnv,
} from './test-helpers'

async function addReal(env: RecurringEnv, over: Record<string, unknown> = {}) {
  const { transaction } = await env.ledger.svc.createTransaction(env.ledger.ctx, {
    accountId: 'acc-a',
    kind: 'EXPENSE',
    amount: 10_200,
    date: day('2026-10-09'),
    description: 'PIX enviado - Operadora Alfa',
    source: 'QUICKADD',
    ...over,
  })
  return transaction
}

describe('matchIncomingTransaction / applyMatch', () => {
  it('MATCHED: o previsto absorve o real, sem dupla contagem (CA-05)', async () => {
    const env = makeRecurringEnv()
    const { series } = await createSeries(USER, bill(), env.deps)
    const real = await addReal(env, {
      importHash: 'h1',
      categoryId: 'cat-1',
      categorySource: 'USER',
      notes: 'nota',
      tags: ['x'],
    })

    const result = await matchIncomingTransaction(USER, real.id, env.deps)

    expect(result).toMatchObject({ status: 'MATCHED', applied: true })
    expect(result.transactionId).toBe(result.plannedId)
    expect(txnsOf(env)).toHaveLength(3)
    expect(txnsOf(env)[0]).toMatchObject({
      status: 'CLEARED',
      amount: -10_200,
      date: day('2026-10-09'),
      description: 'PIX enviado - Operadora Alfa',
      occurrenceKey: `${series.id}:2026-10-08`,
      importHash: 'h1',
      categoryId: 'cat-1',
      categorySource: 'USER',
      notes: 'nota',
      tags: ['x'],
    })
    expect(cachedBuckets(env.ledger.repo, 'acc-a')).toMatchObject({
      cleared: -10_200,
      planned: -20_000,
    })
    expectCacheMatchesLedger(env.ledger.repo)

    // RN-06: o previsto casado não volta a ser candidato.
    const again = await addReal(env)
    expect((await matchIncomingTransaction(USER, again.id, env.deps)).status).toBe('NO_MATCH')
    await expect(
      applyMatch(USER, { incomingId: again.id, plannedId: result.plannedId! }, env.deps),
    ).rejects.toMatchObject({ code: 'RECURRING_NOT_PLANNED' })
  })

  it('AMBIGUOUS: nenhum previsto muda e o real fica NEEDS_REVIEW (CA-06)', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill(), env.deps)
    await createSeries(USER, bill(), env.deps)
    const before = txnsOf(env)
    const real = await addReal(env, { rawDescription: 'CRU', importHash: 'h2' })

    const result = await matchIncomingTransaction(USER, real.id, env.deps)

    expect(result).toMatchObject({
      status: 'AMBIGUOUS',
      applied: false,
      reviewMarked: true,
      plannedId: null,
    })
    expect(result.candidates).toHaveLength(2)
    expect(result.originalTransactionId).toBe(real.id)
    const marked = env.ledger.repo.txns.get(result.transactionId)!
    expect(marked).toMatchObject({
      review: 'NEEDS_REVIEW',
      rawDescription: 'CRU',
      importHash: 'h2',
      amount: -10_200,
    })
    expect(txnsOf(env).filter((t) => t.status === 'PLANNED')).toEqual(
      before.filter((t) => t.status === 'PLANNED'),
    )
    expectCacheMatchesLedger(env.ledger.repo)

    const second = await matchIncomingTransaction(USER, result.transactionId, env.deps)
    expect(second.transactionId).toBe(result.transactionId)
  })

  it('não apaga nem recria lançamento com vínculos de outros módulos', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill(), env.deps)
    const real = await addReal(env)
    env.repo.dependents.add(real.id)
    const result = await matchIncomingTransaction(USER, real.id, env.deps)
    expect(result).toMatchObject({
      status: 'MATCHED',
      applied: false,
      reason: 'HAS_DEPENDENTS',
      transactionId: real.id,
    })
    await expect(
      applyMatch(USER, { incomingId: real.id, plannedId: result.candidates[0]!.id }, env.deps),
    ).rejects.toMatchObject({ code: 'RECURRING_MATCH_NOT_ALLOWED' })
    expect(txnsOf(env)).toHaveLength(4)
  })

  it('parcela prevista de cartão não absorve uma compra nova', async () => {
    const env = makeRecurringEnv()
    const parcel = await addReal(env, {
      accountId: 'acc-card',
      amount: 10_000,
      date: day('2026-10-08'),
      description: 'Loja Ficticia (2/3)',
      status: 'PLANNED',
    })
    env.repo.dependents.add(parcel.id)
    const real = await addReal(env, {
      accountId: 'acc-card',
      amount: 10_000,
      date: day('2026-10-05'),
      description: 'Loja Ficticia',
    })

    expect(await matchIncomingTransaction(USER, real.id, env.deps)).toMatchObject({
      status: 'NO_MATCH',
      transactionId: real.id,
    })
    await expect(
      applyMatch(USER, { incomingId: real.id, plannedId: parcel.id }, env.deps),
    ).rejects.toMatchObject({ code: 'RECURRING_MATCH_NOT_ALLOWED' })
    expect(txnsOf(env, 'acc-card')).toHaveLength(2)
  })

  it('ignora lançamentos não elegíveis e de outro usuário', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill(), env.deps)
    const planned = txnsOf(env)[0]!
    expect(await matchIncomingTransaction(USER, planned.id, env.deps)).toMatchObject({
      reason: 'NOT_ELIGIBLE',
    })
    const real = await addReal(env)
    await expect(matchIncomingTransaction(OTHER_USER, real.id, env.deps)).rejects.toMatchObject({
      code: 'RECURRING_TXN_NOT_FOUND',
    })
    for (const incomingId of [planned.id, txnsOf(env)[2]!.id]) {
      await expect(
        applyMatch(USER, { incomingId, plannedId: planned.id }, env.deps),
      ).rejects.toMatchObject({ code: 'RECURRING_MATCH_NOT_ALLOWED' })
    }
  })

  it('transferência casa pelo par e não com despesa', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill({ kind: 'TRANSFER', toAccountId: 'acc-sav' }), env.deps)
    const expense = await addReal(env)
    expect((await matchIncomingTransaction(USER, expense.id, env.deps)).status).toBe('NO_MATCH')

    const pair = await env.ledger.svc.createTransfer(env.ledger.ctx, {
      sourceAccountId: 'acc-a',
      destinationAccountId: 'acc-sav',
      amount: 10_000,
      date: day('2026-10-08'),
      description: 'Operadora Alfa',
    })
    const result = await matchIncomingTransaction(USER, pair.incoming.id, env.deps)
    expect(result).toMatchObject({ status: 'MATCHED', applied: true })
    expect(txnsOf(env, 'acc-sav').map((t) => t.status)).toEqual(['CLEARED', 'PLANNED', 'PLANNED'])
    expectCacheMatchesLedger(env.ledger.repo)
  })
})

describe('atrasados e confirmação manual', () => {
  it('listOutstanding com daysOverdue, do mais antigo (CA-07)', async () => {
    const env = makeRecurringEnv('2026-10-05T12:00:00.000Z')
    const { series } = await createSeries(
      USER,
      bill({ dayOfMonth: 1, dtstart: '2026-09-01' }),
      env.deps,
    )
    await createSeries(
      USER,
      bill({ kind: 'TRANSFER', toAccountId: 'acc-sav', dayOfMonth: 1, dtstart: '2026-10-01' }),
      env.deps,
    )
    await env.ledger.svc.createTransaction(env.ledger.ctx, {
      accountId: 'acc-a',
      kind: 'INCOME',
      amount: 5_000,
      date: day('2026-09-20'),
      description: 'Previsto avulso',
      status: 'PLANNED',
    })

    const items = await listOutstanding(USER, '2026-10-05', env.deps)

    expect(items.map((i) => [i.date, i.daysOverdue])).toEqual([
      ['2026-09-01', 34],
      ['2026-09-20', 15],
      ['2026-10-01', 4],
      ['2026-10-01', 4],
    ])
    expect(items[0]).toMatchObject({ seriesId: series.id, seriesKind: 'BILL', isIncome: false })
    expect(items[1]).toMatchObject({ seriesName: null, dayTolerance: 3, isIncome: true })
    expect(await listOutstanding(OTHER_USER, '2026-10-05', env.deps)).toEqual([])
  })

  it('confirma com o previsto ou com valor/data reais', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill(), env.deps)
    const [first, second] = txnsOf(env)
    const a = await confirmPlanned(USER, { transactionId: first!.id }, env.deps)
    expect(a.transaction).toMatchObject({ status: 'CLEARED', amount: -10_000 })
    expect(a.transaction.date).toEqual(day('2026-10-05'))
    const b = await confirmPlanned(
      USER,
      { transactionId: second!.id, amount: 9_000, date: '2026-10-04' },
      env.deps,
    )
    expect(b.transaction).toMatchObject({ amount: -9_000, date: day('2026-10-04') })
    expectCacheMatchesLedger(env.ledger.repo)
    await expect(
      confirmPlanned(USER, { transactionId: first!.id }, env.deps),
    ).rejects.toMatchObject({ code: 'RECURRING_NOT_PLANNED' })
    await expect(
      confirmPlanned(USER, { transactionId: first!.id, amount: 0 }, env.deps),
    ).rejects.toMatchObject({ code: 'RECURRING_INVALID_INPUT' })
  })

  it('renda MEI é confirmada pelo módulo income', async () => {
    const env = makeRecurringEnv()
    const { transaction } = await env.ledger.svc.upsertPlannedByOccurrenceKey(env.ledger.ctx, {
      accountId: 'acc-a',
      kind: 'INCOME',
      amount: 5_000,
      date: day('2026-10-05'),
      description: 'Renda prevista',
      occurrenceKey: 'income:rule:2026-10-05',
    })
    await expect(
      confirmPlanned(USER, { transactionId: transaction.id }, env.deps),
    ).rejects.toMatchObject({ code: 'RECURRING_USE_INCOME_CONFIRM' })
  })
})

describe('autoConfirm seguido do lançamento real', () => {
  async function autoConfirmed() {
    const env = makeRecurringEnv()
    const { series } = await createSeries(USER, bill({ autoConfirm: true }), env.deps)
    env.clock.now = new Date('2026-10-08T12:00:00.000Z')
    await runDailyJob(env.deps)
    expect(txnsOf(env)[0]).toMatchObject({ status: 'CLEARED', amount: -10_000 })
    return { env, series }
  }

  it('o real substitui o confirmado automático, sem duplicar', async () => {
    const { env, series } = await autoConfirmed()
    const count = txnsOf(env).length
    const real = await addReal(env, { importHash: 'sintetico-h' })

    const result = await matchIncomingTransaction(USER, real.id, env.deps)

    expect(result).toMatchObject({ status: 'MATCHED', applied: true })
    expect(txnsOf(env)).toHaveLength(count)
    expect(txnsOf(env)[0]).toMatchObject({
      status: 'CLEARED',
      amount: -10_200,
      occurrenceKey: `${series.id}:2026-10-08`,
      importHash: 'sintetico-h',
    })
    expect(cachedBuckets(env.ledger.repo, 'acc-a')).toMatchObject({ cleared: -10_200 })
    expectCacheMatchesLedger(env.ledger.repo)

    // Já vinculado: um segundo lançamento igual não o substitui de novo.
    const again = await addReal(env)
    expect((await matchIncomingTransaction(USER, again.id, env.deps)).status).toBe('NO_MATCH')
  })

  it('confirmado editado pelo dono não é substituído (ADR-024)', async () => {
    const { env } = await autoConfirmed()
    await env.ledger.svc.updateTransaction(env.ledger.ctx, txnsOf(env)[0]!.id, { amount: 9_900 })
    const real = await addReal(env)
    expect((await matchIncomingTransaction(USER, real.id, env.deps)).status).toBe('NO_MATCH')
  })
})

describe('categoria no casamento', () => {
  it.each([
    ['RULE', 'cat-1'],
    ['USER', 'cat-2'],
  ] as const)('origem %s no lançamento real', async (categorySource, expected) => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill({ categoryId: 'cat-1' }), env.deps)
    const real = await addReal(env, { categoryId: 'cat-2', categorySource })
    await matchIncomingTransaction(USER, real.id, env.deps)
    expect(txnsOf(env)[0]).toMatchObject({ status: 'CLEARED', categoryId: expected })
  })
})
