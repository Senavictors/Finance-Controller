import { describe, expect, it } from 'vitest'
import { expectCacheMatchesLedger } from '@/server/modules/ledger/testing'
import { createSeries } from './create-series'
import { deactivateSeries } from './deactivate-series'
import { listSeries } from './list-series'
import { materializeSeries } from './materialize-series'
import { runDailyJob } from './run-daily-job'
import { bill, isoDates, makeRecurringEnv, OTHER_USER, txnsOf, USER } from './test-helpers'
import { updateSeries } from './update-series'

describe('criação e materialização', () => {
  it('cria PLANNED até hoje + 90 e rodar de novo cria zero (CA-03)', async () => {
    const env = makeRecurringEnv()
    const { series, materialized } = await createSeries(USER, bill(), env.deps)
    expect(materialized.created).toBe(3)
    expect(isoDates(env)).toEqual(['2026-10-08', '2026-11-08', '2026-12-08'])
    expect(txnsOf(env)[0]).toMatchObject({
      status: 'PLANNED',
      source: 'RECURRING',
      review: 'REVIEWED',
      amount: -10_000,
      seriesId: series.id,
      occurrenceKey: `${series.id}:2026-10-08`,
    })
    expect(series.materializedUntil?.toISOString().slice(0, 10)).toBe('2027-01-03')
    expect((await materializeSeries(USER, series.id, env.deps)).created).toBe(0)
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('não recria uma ocorrência já existente mesmo sem materializedUntil', async () => {
    const env = makeRecurringEnv()
    const { series } = await createSeries(USER, bill(), env.deps)
    env.repo.series.get(series.id)!.materializedUntil = null
    expect((await materializeSeries(USER, series.id, env.deps)).created).toBe(0)
    expect(txnsOf(env)).toHaveLength(3)
  })

  it('transferência gera par; para cartão vira CARD_PAYMENT', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill({ kind: 'TRANSFER', toAccountId: 'acc-sav' }), env.deps)
    await createSeries(USER, bill({ kind: 'TRANSFER', toAccountId: 'acc-card' }), env.deps)
    expect(txnsOf(env, 'acc-sav').map((t) => [t.kind, t.amount])).toEqual(
      Array(3).fill(['TRANSFER', 10_000]),
    )
    expect(txnsOf(env, 'acc-card')[0]?.kind).toBe('CARD_PAYMENT')
    expect((await runDailyJob(env.deps)).created).toBe(0)
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('série com incomeRuleId não é materializada aqui (RN-12)', async () => {
    const env = makeRecurringEnv()
    const { materialized } = await createSeries(
      USER,
      bill({ kind: 'INCOME', incomeRuleId: 'rule-1' }),
      env.deps,
    )
    expect(materialized.created).toBe(0)
    expect(txnsOf(env)).toEqual([])
  })

  it('valida conta, referências e entrada', async () => {
    const env = makeRecurringEnv()
    env.repo.missingRefs.add('cat-x')
    const cases: Array<[Parameters<typeof bill>[0], string]> = [
      [{ accountId: 'acc-other' }, 'RECURRING_ACCOUNT_NOT_FOUND'],
      [{ accountId: 'acc-old' }, 'RECURRING_ACCOUNT_ARCHIVED'],
      [{ categoryId: 'cat-x' }, 'RECURRING_REF_NOT_FOUND'],
      [
        { kind: 'TRANSFER', accountId: 'acc-card', toAccountId: 'acc-a' },
        'RECURRING_INVALID_INPUT',
      ],
      [{ rrule: 'FREQ=DAILY' }, 'RECURRING_INVALID_INPUT'],
      [{ dayOfMonth: undefined }, 'RECURRING_INVALID_INPUT'],
      [{ dayOfMonth: undefined, rrule: 'FREQ=FOO' }, 'RECURRING_INVALID_RRULE'],
    ]
    for (const [over, code] of cases) {
      await expect(createSeries(USER, bill(over), env.deps)).rejects.toMatchObject({ code })
    }
    expect(env.repo.series.size).toBe(0)
  })
})

describe('edição e desativação', () => {
  it('atualiza futuros no lugar, preserva atrasado, casado e campo travado (RN-09)', async () => {
    const env = makeRecurringEnv('2026-09-05T12:00:00.000Z')
    const { series } = await createSeries(USER, bill({ dtstart: '2026-09-08' }), env.deps)
    const [september, october, november] = txnsOf(env)
    await env.ledger.svc.changeTransactionStatus(env.ledger.ctx, october!.id, 'CLEARED')
    await env.ledger.svc.updateTransaction(env.ledger.ctx, november!.id, { amount: 7_000 })
    env.clock.now = new Date('2026-10-05T12:00:00.000Z')

    const result = await updateSeries(USER, series.id, { amount: 12_000 }, env.deps)

    const byDate = new Map(txnsOf(env).map((t) => [t.date.toISOString().slice(0, 10), t.amount]))
    expect(byDate.get('2026-09-08')).toBe(september!.amount)
    expect(byDate.get('2026-10-08')).toBe(-10_000)
    expect(byDate.get('2026-11-08')).toBe(-7_000)
    expect(byDate.get('2026-12-08')).toBe(-12_000)
    expect(result.materialized).toEqual({ created: 1, updated: 0, removed: 0 })
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('mudar o dia troca os previstos futuros', async () => {
    const env = makeRecurringEnv()
    const { series } = await createSeries(USER, bill(), env.deps)
    const result = await updateSeries(USER, series.id, { dayOfMonth: 20 }, env.deps)
    expect(result.materialized).toEqual({ created: 3, updated: 0, removed: 3 })
    expect(isoDates(env)).toEqual(['2026-10-20', '2026-11-20', '2026-12-20'])
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('transferência: recria o par na conta nova', async () => {
    const env = makeRecurringEnv()
    const { series } = await createSeries(
      USER,
      bill({ kind: 'TRANSFER', toAccountId: 'acc-sav' }),
      env.deps,
    )
    await updateSeries(USER, series.id, { toAccountId: 'acc-b' }, env.deps)
    expect(txnsOf(env, 'acc-sav')).toEqual([])
    expect(txnsOf(env, 'acc-b')).toHaveLength(3)
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('until, rrule e mudança sem efeito em previstos', async () => {
    const env = makeRecurringEnv()
    const { series } = await createSeries(USER, bill(), env.deps)
    await updateSeries(USER, series.id, { until: '2026-10-31' }, env.deps)
    expect(isoDates(env)).toEqual(['2026-10-08'])
    const tolerance = await updateSeries(USER, series.id, { dayTolerance: 5 }, env.deps)
    expect(tolerance.materialized).toEqual({ created: 0, updated: 0, removed: 0 })
    await expect(updateSeries(USER, series.id, {}, env.deps)).rejects.toMatchObject({
      code: 'RECURRING_INVALID_INPUT',
    })
    await expect(
      updateSeries(OTHER_USER, series.id, { name: 'x' }, env.deps),
    ).rejects.toMatchObject({ code: 'RECURRING_SERIES_NOT_FOUND' })
  })

  it('desativar apaga futuros, mantém atrasados e histórico; reativar recria (RN-10)', async () => {
    const env = makeRecurringEnv('2026-09-05T12:00:00.000Z')
    const { series } = await createSeries(USER, bill({ dtstart: '2026-09-08' }), env.deps)
    env.clock.now = new Date('2026-10-05T12:00:00.000Z')

    const result = await deactivateSeries(USER, series.id, env.deps)

    expect(result.removed).toBe(2)
    expect(result.series.isActive).toBe(false)
    expect(isoDates(env)).toEqual(['2026-09-08'])
    expect((await materializeSeries(USER, series.id, env.deps)).created).toBe(0)
    expect((await deactivateSeries(USER, series.id, env.deps)).removed).toBe(0)
    await expect(deactivateSeries(OTHER_USER, series.id, env.deps)).rejects.toMatchObject({
      code: 'RECURRING_SERIES_NOT_FOUND',
    })

    await updateSeries(USER, series.id, { isActive: true }, env.deps)
    expect(isoDates(env)).toEqual(['2026-09-08', '2026-10-08', '2026-11-08', '2026-12-08'])
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('lista séries com a próxima data, só do usuário', async () => {
    const env = makeRecurringEnv()
    const { series } = await createSeries(USER, bill(), env.deps)
    expect(await listSeries(USER, {}, env.deps)).toMatchObject([
      { id: series.id, nextDate: '2026-10-08', dtstart: '2026-10-08', until: null },
    ])
    expect(await listSeries(OTHER_USER, {}, env.deps)).toEqual([])
    await deactivateSeries(USER, series.id, env.deps)
    expect((await listSeries(USER, {}, env.deps))[0]?.nextDate).toBeNull()
    expect(await listSeries(USER, { activeOnly: true }, env.deps)).toEqual([])
  })
})

describe('job diário', () => {
  it('duas vezes seguidas: a segunda cria e confirma zero (RN-03)', async () => {
    const env = makeRecurringEnv()
    await createSeries(
      USER,
      bill({ autoConfirm: true, dayOfMonth: 5, dtstart: '2026-10-05' }),
      env.deps,
    )
    env.clock.now = new Date('2026-11-05T12:00:00.000Z')
    const first = await runDailyJob(env.deps)
    expect(first).toMatchObject({ series: 1, created: 1, confirmed: 2, failed: 0 })
    const second = await runDailyJob(env.deps)
    expect(second).toEqual({ series: 1, created: 0, confirmed: 0, outstanding: 0, failed: 0 })
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('autoConfirm vira CLEARED com NEEDS_REVIEW, na mesma ocorrência (CA-08)', async () => {
    const env = makeRecurringEnv()
    const { series } = await createSeries(
      USER,
      bill({ autoConfirm: true, dayOfMonth: 5, dtstart: '2026-10-05' }),
      env.deps,
    )
    await createSeries(
      USER,
      bill({
        kind: 'TRANSFER',
        toAccountId: 'acc-sav',
        autoConfirm: true,
        dayOfMonth: 5,
        dtstart: '2026-10-05',
      }),
      env.deps,
    )
    const result = await runDailyJob(env.deps)
    expect(result.confirmed).toBe(2)
    const confirmed = txnsOf(env).filter((t) => t.status === 'CLEARED')
    expect(confirmed).toHaveLength(2)
    expect(confirmed.every((t) => t.review === 'NEEDS_REVIEW')).toBe(true)
    expect(confirmed.map((t) => t.occurrenceKey)).toContain(`${series.id}:2026-10-05`)
    expect(txnsOf(env, 'acc-sav')[0]).toMatchObject({ status: 'CLEARED', amount: 10_000 })
    expectCacheMatchesLedger(env.ledger.repo)
  })

  it('autoConfirm não é retroativo; atrasados são contados', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill({ autoConfirm: true, dtstart: '2026-08-08' }), env.deps)
    const result = await runDailyJob(env.deps)
    expect(result).toMatchObject({ confirmed: 0, outstanding: 2 })
    expect(txnsOf(env).every((t) => t.status === 'PLANNED')).toBe(true)
  })

  it('isola usuários e segue depois de uma série com erro', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill(), env.deps)
    await createSeries(OTHER_USER, bill({ accountId: 'acc-other' }), env.deps)
    env.clock.now = new Date('2026-11-10T12:00:00.000Z')
    const only = await runDailyJob(env.deps, { userId: USER })
    expect(only).toMatchObject({ series: 1, created: 2 })
    expect(txnsOf(env, 'acc-other')).toHaveLength(3)

    env.clock.now = new Date('2026-12-10T12:00:00.000Z')
    env.ledger.repo.failOn('insertTxn')
    const all = await runDailyJob(env.deps)
    expect(all).toMatchObject({ series: 2, created: 3, failed: 1 })
  })

  it('autoConfirm em conta arquivada não confirma nem derruba o job', async () => {
    const env = makeRecurringEnv()
    await createSeries(
      USER,
      bill({ autoConfirm: true, dayOfMonth: 5, dtstart: '2026-10-05' }),
      env.deps,
    )
    env.repo.accounts.get('acc-a')!.isArchived = true
    env.ledger.repo.accounts.get('acc-a')!.isArchived = true
    expect(await runDailyJob(env.deps)).toMatchObject({ confirmed: 0, failed: 0 })
  })

  it('série em conta arquivada não gera nem falha', async () => {
    const env = makeRecurringEnv()
    await createSeries(USER, bill(), env.deps)
    env.repo.accounts.get('acc-a')!.isArchived = true
    env.clock.now = new Date('2026-11-10T12:00:00.000Z')
    expect(await runDailyJob(env.deps)).toMatchObject({ created: 0, failed: 0 })
  })
})
