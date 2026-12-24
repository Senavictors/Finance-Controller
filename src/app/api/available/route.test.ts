import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), getAvailable: vi.fn() }))

vi.mock('@/server/auth', () => ({ requireAuth: mocks.requireAuth }))
vi.mock('@/server/modules/budget/application/get-available', () => ({
  getAvailable: mocks.getAvailable,
}))
vi.mock('@/server/modules/budget/infra/default-deps', () => ({ getAvailableDeps: () => 'deps' }))
vi.mock('@/server/modules/ledger', () => ({
  mapErrorToHttp: (error: Error) => ({
    status: error.name === 'ZodError' ? 400 : 401,
    body: { error: 'erro', code: error.name },
  }),
}))

const { GET } = await import('./route')

const call = (query = '') => GET(new NextRequest(`http://localhost/api/available${query}`))

describe('GET /api/available', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-10-05T12:00:00.000Z') })
    mocks.requireAuth.mockReset().mockResolvedValue({ userId: 'user-a' })
    mocks.getAvailable.mockReset().mockResolvedValue({ mode: 'NORMAL' })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('devolve o resultado do usuário autenticado com o dia de São Paulo', async () => {
    const response = await call()
    expect(await response.json()).toEqual({ mode: 'NORMAL' })
    expect(mocks.getAvailable).toHaveBeenCalledWith('user-a', { today: '2026-10-05' }, 'deps')
  })

  it('sem sessão não chama o use-case', async () => {
    mocks.requireAuth.mockRejectedValue(new Error('sem sessão'))
    expect((await call()).status).toBe(401)
    expect(mocks.getAvailable).not.toHaveBeenCalled()
  })

  it('fora de produção aceita date e recusa data inexistente', async () => {
    await call('?date=2026-02-10')
    expect(mocks.getAvailable).toHaveBeenCalledWith('user-a', { today: '2026-02-10' }, 'deps')
    expect((await call('?date=2026-02-30')).status).toBe(400)
  })

  it('em produção ignora date', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    await call('?date=2030-01-01')
    expect(mocks.getAvailable).toHaveBeenCalledWith('user-a', { today: '2026-10-05' }, 'deps')
  })
})
