/** FC2-EX-11: cobrado x previsto na fatura. Cartão fecha dia 10; "hoje" é 2026-10-05. */
import { describe, expect, it } from 'vitest'

import { applyMatchInUow } from '@/server/modules/recurring/application/apply-match'
import type { RecurringDeps } from '@/server/modules/recurring/application/ports'

import { USER, day, errorCodeOf, makeCardsEnv } from './test-helpers'

const ctx = { userId: USER }
const SERIES = 'sintetico-serie'
const KEY = '2026-10'

async function seed() {
  const env = makeCardsEnv()
  await env.fund('chk', 500_000)
  await env.svc.createCardPurchase(ctx, {
    accountId: 'card',
    amount: 80_000,
    date: day('2026-10-02'),
    description: 'sintetico-compra',
  })
  const planned = await env.ledger.createTransaction(ctx, {
    accountId: 'card',
    kind: 'EXPENSE',
    amount: 60_000,
    date: day('2026-10-08'),
    description: 'sintetico-assinatura',
    status: 'PLANNED',
    seriesId: SERIES,
  })
  await env.svc.listStatements(ctx, 'card') // vincula a assinatura à fatura
  const statementId = env.statementByKey('card', KEY).id
  await env.svc.payStatement(ctx, {
    statementId,
    sourceAccountId: 'chk',
    amount: 50_000,
    date: day('2026-10-05'),
  })
  const current = async () =>
    (await env.svc.listStatements(ctx, 'card')).find((s) => s.statementKey === KEY)!
  return { env, statementId, current, plannedId: planned.transaction.id }
}

describe('fatura: cobrado x previsto', () => {
  it('em aberto só do cobrado; previsto à parte, sem ocupar limite', async () => {
    const { env, statementId, current } = await seed()
    expect(await current()).toMatchObject({
      total: 80_000,
      paid: 50_000,
      open: 30_000,
      predicted: 60_000,
    })

    const summary = await env.svc.getCardSummary(ctx, 'card')
    expect(summary.used).toBe(30_000)
    expect(summary.currentStatement).toMatchObject({ open: 30_000, predicted: 60_000 })

    const detail = await env.svc.getStatementDetail(ctx, statementId)
    expect(detail.totals).toMatchObject({ net: 80_000, open: 30_000 })
    expect(detail.statement.predicted).toBe(60_000)
    expect(detail.predictedIds).toHaveLength(1)

    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(overview.current).toMatchObject({ open: 30_000, predicted: 60_000 })
    expect(overview.selected.totals.net).toBe(80_000)

    // O cache segue com o previsto: é o que as projeções de caixa leem.
    expect(env.statementByKey('card', KEY).totalAmount).toBe(140_000)
    env.expectConsistent()
  })

  it('pagamento é limitado ao cobrado', async () => {
    const { env, statementId } = await seed()
    const code = await errorCodeOf(() =>
      env.svc.payStatement(ctx, {
        statementId,
        sourceAccountId: 'chk',
        amount: 30_001,
        date: day('2026-10-05'),
      }),
    )
    expect(code).toBe('STATEMENT_OVERPAYMENT')
  })

  it('quando a data chega, a assinatura sai do previsto e entra no em aberto', async () => {
    const { env, current } = await seed()
    env.setNow('2026-10-08')
    expect(await current()).toMatchObject({ total: 140_000, open: 90_000, predicted: 0 })
    expect((await env.svc.getCardSummary(ctx, 'card')).used).toBe(90_000)
  })

  it('casada com o lançamento real, conta uma vez só', async () => {
    const { env, current, plannedId } = await seed()
    const real = await env.ledger.createTransaction(ctx, {
      accountId: 'card',
      kind: 'EXPENSE',
      amount: 60_000,
      date: day('2026-10-05'),
      description: 'sintetico-cobranca',
    })
    const deps = {
      repo: {
        findSeriesByIds: async () => [{ id: SERIES, isActive: true }],
        hasDependents: async () => false,
      },
    } as unknown as Pick<RecurringDeps, 'repo'>
    await env.ledger.runInTransaction(ctx, (uow) =>
      applyMatchInUow(deps, uow, { incomingId: real.transaction.id, plannedId }),
    )
    expect(await current()).toMatchObject({ total: 140_000, open: 90_000, predicted: 0 })
    expect((await env.svc.getCardSummary(ctx, 'card')).used).toBe(90_000)
  })

  it('parcela futura fica no total da fatura dela, não no previsto', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 30_000,
      installmentCount: 3,
      date: day('2026-10-02'),
      description: 'sintetico-parcelada',
    })
    const next = (await env.svc.listStatements(ctx, 'card')).find(
      (s) => s.statementKey === '2026-11',
    )
    expect(next).toMatchObject({ total: 10_000, open: 10_000, predicted: 0 })
  })
})
