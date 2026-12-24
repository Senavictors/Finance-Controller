import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthError } from '@/server/auth/errors'
import { createMerchantsService } from '@/server/modules/merchants'
import { createInMemoryMerchantRepository } from '@/server/modules/merchants/infra/in-memory-merchant-repository'

// Sem banco nem sessão real: `requireAuth` e a instância do serviço são substituídos.
const state = vi.hoisted(() => ({ userId: null as string | null, service: null as unknown }))

vi.mock('@/server/auth', () => ({
  requireAuth: async () => {
    if (!state.userId) throw new (await import('@/server/auth/errors')).AuthError()
    return { userId: state.userId, sessionId: 's1' }
  },
  AuthError,
}))
vi.mock('@/server/modules/merchants/service', () => ({
  getMerchantsService: () => state.service,
}))

const { GET } = await import('./memory/route')

const store = createInMemoryMerchantRepository()
const service = createMerchantsService({ merchants: store.repository, today: () => '2026-12-23' })

beforeEach(async () => {
  store.merchants.length = 0
  store.txns.length = 0
  state.userId = 'u1'
  state.service = service
  for (const [userId, description] of [
    ['u1', 'uber'],
    ['u2', 'spotify'],
  ] as const) {
    const merchant = await service.resolveMerchant(userId, description)
    store.txns.push({
      id: `t-${userId}`,
      userId,
      merchantId: merchant!.id,
      accountId: 'a1',
      categoryId: 'c1',
      date: '2020-01-01',
      kind: 'EXPENSE',
      isRefund: false,
      amountCents: 1800,
    })
  }
})

describe('GET /api/merchants/memory', () => {
  it('sem sessão -> 401', async () => {
    state.userId = null
    expect((await GET()).status).toBe(401)
  })

  it('devolve só os dados do usuário', async () => {
    const response = await GET()
    expect(response.status).toBe(200)
    const body = (await response.json()) as { merchants: { key: string }[]; recent: unknown[] }
    expect(body.merchants.map((merchant) => merchant.key)).toEqual(['uber'])
    expect(Array.isArray(body.recent)).toBe(true)
  })

  it('erro inesperado -> 500 sem vazar detalhes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    state.service = {
      listMerchantMemory: async () => {
        throw new Error('segredo interno')
      },
    }
    const response = await GET()
    expect(response.status).toBe(500)
    expect(JSON.stringify(await response.json())).not.toContain('segredo')
  })
})
