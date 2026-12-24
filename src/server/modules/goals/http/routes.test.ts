import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGoalsEnv } from '../application/test-helpers'

const state: { env: ReturnType<typeof makeGoalsEnv>; userId: string | null } = {
  env: undefined as unknown as ReturnType<typeof makeGoalsEnv>,
  userId: 'user-1',
}

vi.mock('@/server/auth', () => ({
  requireAuth: async () => {
    if (!state.userId) throw Object.assign(new Error('Unauthorized'), { name: 'AuthError' })
    return { userId: state.userId, sessionId: 's1' }
  },
}))
vi.mock('@/server/modules/goals/infra/default-deps', () => ({
  getGoalsDeps: () => state.env.deps,
}))

const collection = await import('@/app/api/goals/route')
const item = await import('@/app/api/goals/[id]/route')
const contributions = await import('@/app/api/goals/[id]/contributions/route')
const purchase = await import('@/app/api/goals/[id]/purchase/route')
const reorder = await import('@/app/api/goals/reorder/route')

const req = (method: string, body?: unknown, query = '') =>
  new NextRequest(`http://localhost/api/goals${query}`, {
    method,
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  state.env = makeGoalsEnv()
  state.userId = 'user-1'
})

describe('rotas de metas', () => {
  it('sem sessão: 401 em todas', async () => {
    state.userId = null
    const responses = await Promise.all([
      collection.GET(req('GET')),
      collection.POST(req('POST', {})),
      item.PATCH(req('PATCH', {}), ctx('x')),
      item.DELETE(req('DELETE'), ctx('x')),
      contributions.POST(req('POST', {}), ctx('x')),
      purchase.POST(req('POST', {}), ctx('x')),
      reorder.POST(req('POST', {})),
    ])
    expect(responses.map((r) => r.status)).toEqual(Array(7).fill(401))
  })

  it('fluxo completo e mapeamento de erros', async () => {
    const created = await collection.POST(
      req('POST', { kind: 'WISH', name: 'Fone', targetCents: 90_000, targetDate: '2027-01-05' }),
    )
    expect(created.status).toBe(201)
    const { goal } = await created.json()

    const added = await contributions.POST(req('POST', { amountCents: 100 }), ctx(goal.id))
    expect(added.status).toBe(201)
    const tooMuch = await contributions.POST(req('POST', { amountCents: -101 }), ctx(goal.id))
    expect(tooMuch.status).toBe(409)
    expect((await tooMuch.json()).code).toBe('INSUFFICIENT_SAVED')

    expect((await item.PATCH(req('PATCH', { name: 'Fone 2' }), ctx(goal.id))).status).toBe(200)
    expect((await item.PATCH(req('PATCH', '{'), ctx(goal.id))).status).toBe(400)
    expect((await collection.POST(req('POST', { kind: 'X' }))).status).toBe(400)

    const body = { accountId: 'acc-a', clientRequestId: 'req-1' }
    expect((await purchase.POST(req('POST', body), ctx(goal.id))).status).toBe(201)
    expect((await purchase.POST(req('POST', body), ctx(goal.id))).status).toBe(200)

    expect((await reorder.POST(req('POST', { orderedIds: [] }))).status).toBe(200)
    expect((await item.DELETE(req('DELETE'), ctx(goal.id))).status).toBe(200)
    expect((await item.DELETE(req('DELETE'), ctx('nao-existe'))).status).toBe(404)
    const listed = await collection.GET(req('GET', undefined, '?includeArchived=1'))
    expect((await listed.json()).goals).toHaveLength(1)
  })

  it('erro de cartão vira 400 sem 500', async () => {
    state.env.cards.addAccount({ id: 'acc-card', userId: 'user-1', type: 'CREDIT_CARD' })
    const created = await collection.POST(
      req('POST', { kind: 'WISH', name: 'Fone', targetCents: 100 }),
    )
    const { goal } = await created.json()
    const response = await purchase.POST(req('POST', { accountId: 'acc-card' }), ctx(goal.id))
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('CARD_NOT_CONFIGURED')
  })
})
