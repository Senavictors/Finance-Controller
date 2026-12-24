import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecurringEnv, type RecurringEnv } from '../application/test-helpers'

// Sessão e wiring Prisma são mockados; o segredo de cron usa a verificação real.
const state: { env: RecurringEnv; userId: string | null } = {
  env: undefined as unknown as RecurringEnv,
  userId: 'user-1',
}

const job = vi.hoisted(() => ({ run: vi.fn() }))

vi.mock('@/server/auth', async () => {
  const secrets =
    await vi.importActual<typeof import('@/server/auth/secrets')>('@/server/auth/secrets')
  const { AuthError } =
    await vi.importActual<typeof import('@/server/auth/errors')>('@/server/auth/errors')
  return {
    AuthError,
    requireCronSecret: secrets.requireCronSecret,
    requireAuth: async () => {
      if (!state.userId) throw new AuthError()
      return { userId: state.userId, sessionId: 's1' }
    },
  }
})
vi.mock('@/server/modules/recurring/infra/default-deps', () => ({
  getRecurringDeps: () => state.env.deps,
}))
vi.mock('@/server/modules/recurring/application/run-daily-job', () => ({ runDailyJob: job.run }))

const collection = await import('@/app/api/recurring/route')
const item = await import('@/app/api/recurring/[id]/route')
const cron = await import('@/app/api/cron/recurring/route')

const BASE = 'http://localhost/api/recurring'
const req = (method: string, path = '', body?: unknown) =>
  new NextRequest(`${BASE}${path}`, {
    method,
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const cronRequest = (authorization?: string) =>
  new NextRequest('http://localhost/api/cron/recurring', {
    headers: authorization ? { authorization } : {},
  })

const SECRET = 'segredo-de-teste'
const counts = { series: 1, created: 2, confirmed: 0, outstanding: 1, failed: 0 }

beforeEach(() => {
  state.env = makeRecurringEnv()
  state.userId = 'user-1'
  job.run.mockResolvedValue(counts)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.stubEnv('CRON_SECRET', SECRET)
})
afterEach(() => vi.unstubAllEnvs())

describe('GET /api/cron/recurring (CA-04)', () => {
  it('401 sem header, com segredo errado ou sem CRON_SECRET; nada roda', async () => {
    expect((await cron.GET(cronRequest())).status).toBe(401)
    expect((await cron.GET(cronRequest('Bearer errado'))).status).toBe(401)
    vi.stubEnv('CRON_SECRET', '')
    expect((await cron.GET(cronRequest(`Bearer ${SECRET}`))).status).toBe(401)
    expect(job.run).not.toHaveBeenCalled()
  })

  it('200 com as contagens', async () => {
    const response = await cron.GET(cronRequest(`Bearer ${SECRET}`))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(counts)
  })

  it('500 quando alguma série falha', async () => {
    job.run.mockResolvedValue({ ...counts, failed: 1 })
    expect((await cron.GET(cronRequest(`Bearer ${SECRET}`))).status).toBe(500)
  })
})

describe('CRUD /api/recurring', () => {
  const body = {
    kind: 'BILL',
    name: 'Operadora Alfa',
    accountId: 'acc-a',
    amount: 10_000,
    dayOfMonth: 31,
    dtstart: '2026-10-31',
  }

  it('sem sessão: 401', async () => {
    state.userId = null
    expect((await collection.GET(req('GET'))).status).toBe(401)
    expect((await collection.POST(req('POST', '', body))).status).toBe(401)
    expect((await item.PATCH(req('PATCH', '/x', {}), ctx('x'))).status).toBe(401)
    expect((await item.DELETE(req('DELETE', '/x'), ctx('x'))).status).toBe(401)
  })

  it('cria, lista, edita e desativa', async () => {
    const created = await collection.POST(req('POST', '', body))
    expect(created.status).toBe(201)
    const { series, materialized } = await created.json()
    expect(materialized.created).toBe(3)
    expect(series).toMatchObject({ amount: -10_000, nextDate: '2026-10-31' })
    expect(series).not.toHaveProperty('userId')

    const list = await (await collection.GET(req('GET', '?activeOnly=true'))).json()
    expect(list.series).toHaveLength(1)

    const patched = await item.PATCH(req('PATCH', '/x', { amount: 11_000 }), ctx(series.id))
    expect((await patched.json()).materialized.updated).toBe(3)

    const removed = await item.DELETE(req('DELETE', '/x'), ctx(series.id))
    expect(await removed.json()).toMatchObject({ removed: 3, series: { isActive: false } })
  })

  it('erros: 400 de validação e JSON, 404 de série e conta', async () => {
    expect((await collection.POST(req('POST', '', '{'))).status).toBe(400)
    expect((await collection.POST(req('POST', '', { ...body, amount: -1 }))).status).toBe(400)
    expect((await collection.POST(req('POST', '', { ...body, extra: 1 }))).status).toBe(400)
    expect((await collection.POST(req('POST', '', { ...body, accountId: 'x' }))).status).toBe(404)
    expect((await item.PATCH(req('PATCH', '/x', { name: 'y' }), ctx('x'))).status).toBe(404)
  })
})
