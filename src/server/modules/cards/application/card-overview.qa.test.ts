import { describe, expect, it, vi } from 'vitest'
import { addDays } from '../domain/calendar'
import { day, makeCardsEnv, type CardsEnv } from './test-helpers'

/** QA (FC2-F3-06): a visão da tela sobre o sync em lotes e o recálculo (FC2-F1-11). */

const setDays = (env: CardsEnv, closingDay: number, dueDay: number) =>
  Object.assign(env.cardsRepo.accounts.get('card')!, { closingDay, dueDay })

describe('getCardOverview sobre um cartão recém-importado', () => {
  it('uma chamada vincula 300 lançamentos sem fatura (dias 1/10) e fecha os totais', async () => {
    const env = makeCardsEnv({ today: '2026-12-24' })
    setDays(env, 1, 10)
    const first = day('2026-01-02')
    for (let i = 0; i < 300; i += 1) {
      await env.ledger.createTransaction(env.ctx, {
        accountId: 'card',
        kind: 'EXPENSE',
        amount: 1_000 + i,
        date: addDays(first, Math.floor((i * 355) / 300)),
        description: 'Compra sintética',
        status: 'PENDING',
      })
    }
    const all = 300 * 1_000 + (299 * 300) / 2
    const transactions = vi.spyOn(env.ledgerRepo, 'withTransaction')

    const overview = await env.svc.getCardOverview(env.ctx, 'card')

    // criação das faturas, 3 lotes, recálculo e a leitura da visão
    expect(transactions.mock.calls.length).toBeGreaterThanOrEqual(6)
    expect(env.txnsOf('card').filter((t) => !t.statementId)).toHaveLength(0)
    const statements = [overview.current, ...overview.upcoming, ...overview.past]
    expect(statements.reduce((sum, s) => sum + s.total, 0)).toBe(all)
    expect(overview.summary.used).toBe(all)
    expect(overview.openPrevious.openTotal).toBe(
      overview.openPrevious.statements.reduce((sum, s) => sum + s.open, 0),
    )
    expect(overview.openPrevious.openTotal + overview.current.open).toBe(all)
    expect(overview.current.statementKey).toBe('2027-01')
    expect(overview.selected.totals.net).toBe(overview.current.total)
    expect(overview.installmentsByMonth).toEqual([])
    expect(overview.activePurchases).toEqual([])
    env.expectConsistent()

    const again = await env.svc.getCardOverview(env.ctx, 'card')
    expect(again.openPrevious).toEqual(overview.openPrevious)
    expect(again.current).toEqual(overview.current)
  }, 60_000)
})

describe('getCardOverview depois de mudar os dias e recalcular', () => {
  it('faturas, parcelas por mês e término ficam coerentes com o ciclo novo', async () => {
    const env = makeCardsEnv() // hoje 2026-10-05; fecha 10, vence 17
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 30_000,
      installmentCount: 3,
      date: day('2026-09-15'),
      description: 'Televisão',
    })
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 5_000,
      date: day('2026-10-04'),
      description: 'Mercado sintético',
    })
    const before = await env.svc.getCardOverview(env.ctx, 'card')
    expect(before.installmentsByMonth.map((m) => m.statementKey)).toEqual(['2026-11', '2026-12'])

    setDays(env, 20, 27)
    await env.svc.rebuildCardStatements(env.ctx, { accountId: 'card' })
    const after = await env.svc.getCardOverview(env.ctx, 'card')

    expect(after.current.statementKey).toBe('2026-10')
    expect(after.current.closingDate).toEqual(day('2026-10-20'))
    expect(after.current.dueDate).toEqual(day('2026-10-27'))
    expect(after.current.total).toBe(15_000)
    expect(after.openPrevious.openTotal).toBe(10_000)
    expect(after.openPrevious.statements.map((s) => s.statementKey)).toEqual(['2026-09'])
    expect(after.installmentsByMonth).toEqual([
      { statementKey: '2026-11', amount: 10_000, count: 1 },
    ])
    expect(after.upcoming.map((s) => [s.statementKey, s.total, s.installmentsAmount])).toEqual([
      ['2026-11', 10_000, 10_000],
    ])
    expect(after.activePurchases).toMatchObject([
      { nextNumber: 2, lastStatementKey: '2026-11', lastDueDate: day('2026-11-27') },
    ])
    env.expectConsistent()
  })
})
