import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthError } from '@/server/auth/errors'
import { createReconciliationService } from '@/server/modules/ledger'
import {
  InMemoryReconciliationRepository,
  USER,
  day,
  makeLedgerEnv,
} from '@/server/modules/ledger/testing'

const state = vi.hoisted(() => ({ userId: null as string | null, service: null as unknown }))

vi.mock('@/server/auth', () => ({
  requireAuth: async () => {
    if (!state.userId) throw new (await import('@/server/auth/errors')).AuthError()
    return { userId: state.userId, sessionId: 's1' }
  },
  AuthError,
}))
vi.mock('@/server/modules/ledger/service', () => ({
  getReconciliationService: () => state.service,
}))

const { POST } = await import('./route')
const { GET: BALANCE } = await import('../balance-as-of/route')
const { GET: HISTORY } = await import('../reconciliations/route')

const base = 'http://localhost/api/accounts/acc-a'
const ctx = (id = 'acc-a') => ({ params: Promise.resolve({ id }) })
const post = (body: unknown, id = 'acc-a') =>
  POST(
    new NextRequest(`${base}/reconcile`, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    ctx(id),
  )
const balance = (query: string, id = 'acc-a') =>
  BALANCE(new NextRequest(`${base}/balance-as-of${query}`), ctx(id))
const history = (id = 'acc-a') => HISTORY(new NextRequest(`${base}/reconciliations`), ctx(id))

let env: ReturnType<typeof makeLedgerEnv>

beforeEach(async () => {
  env = makeLedgerEnv()
  state.service = createReconciliationService({
    ...env.deps,
    reconciliations: new InMemoryReconciliationRepository(),
  })
  state.userId = USER
  await env.svc.createTransaction(env.ctx, {
    accountId: 'acc-a',
    kind: 'INCOME',
    amount: 100000,
    date: day('2026-09-10'),
    description: 'Receita Exemplo',
  })
})

const body = { asOfDate: '2026-10-01', bankBalance: 98500 }

describe('rotas de conferência de saldo', () => {
  it('sem sessão: 401', async () => {
    state.userId = null
    const responses = await Promise.all([post(body), balance('?date=2026-10-01'), history()])
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401])
  })

  it('saldo na data', async () => {
    const response = await balance('?date=2026-10-01')
    expect(await response.json()).toEqual({
      accountId: 'acc-a',
      date: '2026-10-01',
      balance: 100000,
      pendingUntilDate: 0,
    })
    expect((await balance('?date=2026-02-30')).status).toBe(400)
    expect((await balance('')).status).toBe(400)
  })

  it('prévia, registro e histórico', async () => {
    const preview = await post(body)
    expect(preview.status).toBe(200)
    expect(await preview.json()).toMatchObject({ status: 'MISMATCH', difference: -1500 })
    expect((await (await history()).json()).reconciliations).toEqual([])

    const done = await post({ ...body, createAdjustment: true })
    expect(await done.json()).toMatchObject({ status: 'ADJUSTED', after: 98500, unchanged: false })
    const [row] = (await (await history()).json()).reconciliations
    expect(row).toMatchObject({
      asOfDate: '2026-10-01',
      status: 'ADJUSTED',
      ledgerBalance: 100000,
      bankBalance: 98500,
      difference: -1500,
    })
    expect(row).not.toHaveProperty('userId')
  })

  it('erros em pt-BR no formato { error, code }', async () => {
    const future = await post({ ...body, asOfDate: '2026-10-06' })
    expect(future.status).toBe(400)
    expect(await future.json()).toEqual({
      error: 'A data da conferência não pode ser futura.',
      code: 'RECON_DATE_IN_FUTURE',
    })

    await post({ ...body, createAdjustment: true })
    const older = await post({ ...body, asOfDate: '2026-09-30' })
    expect(older.status).toBe(409)
    expect((await older.json()).code).toBe('RECON_DATE_BEFORE_LAST')

    const invalid = await post({ asOfDate: '2026-10-01', bankBalance: 10.5 })
    expect(invalid.status).toBe(400)
    expect((await invalid.json()).code).toBe('VALIDATION_FAILED')
    expect((await post({ ...body, extra: 1 })).status).toBe(400)
    expect((await post('{nope')).status).toBe(400)
  })

  it('ajuste movido: 409 com a mensagem', async () => {
    const done = await (await post({ ...body, createAdjustment: true })).json()
    await env.svc.updateTransaction(env.ctx, done.adjustmentTransactionId, { accountId: 'acc-b' })
    const response = await post(body)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error:
        'O ajuste desta conferência foi movido. Devolva-o para a conta e a data originais ou apague-o antes de conferir de novo.',
      code: 'RECON_ADJUSTMENT_MOVED',
    })
  })

  it('conta de outro usuário: 404; arquivada: 409', async () => {
    const responses = await Promise.all([
      post(body, 'acc-other'),
      balance('?date=2026-10-01', 'acc-other'),
      history('acc-other'),
    ])
    expect(responses.map((r) => r.status)).toEqual([404, 404, 404])
    const archived = await post(body, 'acc-old')
    expect(archived.status).toBe(409)
    expect((await archived.json()).code).toBe('LEDGER_ACCOUNT_ARCHIVED')
  })
})
