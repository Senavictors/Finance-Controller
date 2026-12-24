import { describe, expect, it, vi } from 'vitest'
import { addDays } from '../domain/calendar'
import { SYNC_BATCH_SIZE } from './sync-card-statuses'
import { day, makeCardsEnv, type CardsEnv } from './test-helpers'

/** Primeiro vínculo de um histórico importado (dados sintéticos). */

const TOTAL = 1_000

async function imported(env: CardsEnv) {
  const first = day('2025-01-01')
  for (let i = 0; i < TOTAL; i++) {
    await env.ledger.createTransaction(env.ctx, {
      accountId: 'card',
      kind: 'EXPENSE',
      amount: 1_000 + i,
      date: addDays(first, Math.floor((i * 720) / TOTAL)), // ~24 meses
      description: 'Compra sintetica',
      status: i % 2 === 0 ? 'CLEARED' : 'PENDING',
    })
  }
}

const sync = async (env: CardsEnv) =>
  (await env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })).cards[0]!

const unlinked = (env: CardsEnv) => env.txnsOf('card').filter((t) => !t.statementId).length

describe('sync com volume', () => {
  it('vincula tudo em várias transações; rodar de novo não vincula nada', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    await imported(env)
    const transactions = vi.spyOn(env.ledgerRepo, 'withTransaction')

    const report = await sync(env)

    // criação das faturas + lotes + recálculo (as demais chamadas são do próprio uow)
    expect(transactions).toHaveBeenCalledTimes(Math.ceil(TOTAL / SYNC_BATCH_SIZE) + 2)
    expect(report.linked).toBe(TOTAL)
    expect(unlinked(env)).toBe(0)
    expect(report.statements.length).toBeGreaterThanOrEqual(24)
    const total = report.statements.reduce((sum, s) => sum + s.total, 0)
    expect(total).toBe(env.txnsOf('card').reduce((sum, t) => sum - t.amount, 0))
    env.expectConsistent()

    transactions.mockClear()
    expect(await sync(env)).toMatchObject({
      linked: 0,
      promotedToPending: 0,
      promotedToCleared: 0,
      statementsUpdated: 0,
    })
    expect(transactions).toHaveBeenCalledTimes(2)
  }, 60_000)

  it('falha no meio mantém os lotes feitos e a próxima execução termina', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    await imported(env)
    env.ledgerRepo.failOn('updateTxn', SYNC_BATCH_SIZE * 3)

    await expect(sync(env)).rejects.toThrow(/falha injetada/)
    const left = unlinked(env)
    expect(left).toBeGreaterThan(0)
    expect(left).toBeLessThan(TOTAL)

    expect((await sync(env)).linked).toBe(left)
    expect(unlinked(env)).toBe(0)
    env.expectConsistent()
  }, 60_000)
})
