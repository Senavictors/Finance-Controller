import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { decide } from '@/server/auth/proxy-rules'

import { makeDeps, monthly } from '../application/insight-test-helpers'

// Só a sessão e o wiring Prisma são mockados.
const state: { env: ReturnType<typeof makeDeps>; session: boolean } = {
  env: undefined as unknown as ReturnType<typeof makeDeps>,
  session: true,
}

vi.mock('@/server/auth', async () => {
  const { AuthError } =
    await vi.importActual<typeof import('@/server/auth/errors')>('@/server/auth/errors')
  return {
    AuthError,
    requireAuth: async () => {
      if (!state.session) throw new AuthError()
      return { userId: 'sintetico-usuario', sessionId: 's1' }
    },
  }
})
vi.mock('@/server/modules/recurring/infra/insight-deps', () => ({
  getRecurrenceInsightDeps: () => state.env.deps,
}))

const insights = await import('@/app/api/recurring/insights/route')
const dismissal = await import('@/app/api/recurring/suggestions/dismissal/route')

const request = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/recurring/suggestions/dismissal', {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })

const read = async () => (await insights.GET()).json()

beforeEach(() => {
  state.env = makeDeps({ txns: monthly() })
  state.session = true
  vi.stubEnv('MCP_TOKEN', 'sintetico-token')
})
afterEach(() => vi.unstubAllEnvs())

describe('rotas das análises de recorrência', () => {
  it('401 sem sessão, mesmo com o token do conector', async () => {
    state.session = false
    const headers = { authorization: 'Bearer sintetico-token' }
    expect((await insights.GET()).status).toBe(401)
    expect((await dismissal.POST(request('POST', { chave: 'x' }, headers))).status).toBe(401)
    expect((await dismissal.DELETE(request('DELETE', { chave: 'x' }, headers))).status).toBe(401)
    for (const pathname of ['/api/recurring/insights', '/api/recurring/suggestions/dismissal']) {
      expect(decide({ pathname, hasCookie: false })).toBe('unauthorized')
    }
  })

  it('200 com resumo, saúde e sugestões', async () => {
    const response = await insights.GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({
      overview: { hoje: '2026-12-20', sugestoesCount: 1 },
      health: { hoje: '2026-12-20', recorrencias: [] },
      suggestions: { sugestoes: [{ valorTipicoCents: 3000 }], dispensadas: 0 },
    })
  })

  it('GET lê o histórico uma vez só (usa o agregador)', async () => {
    const spy = vi.spyOn(state.env.deps.reader, 'listTransactions')
    await insights.GET()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('dispensa e desfaz', async () => {
    const { chave } = (await read()).suggestions.sugestoes[0]
    expect((await dismissal.POST(request('POST', { chave }))).status).toBe(200)
    expect((await read()).suggestions).toMatchObject({ sugestoes: [], dispensadas: 1 })
    expect((await dismissal.DELETE(request('DELETE', { chave }))).status).toBe(200)
    expect((await read()).suggestions.dispensadas).toBe(0)
  })

  it('404 para chave desconhecida e 400 para corpo inválido', async () => {
    const unknown = { chave: 'sintetico-inexistente' }
    expect((await dismissal.POST(request('POST', unknown))).status).toBe(404)
    expect((await dismissal.DELETE(request('DELETE', unknown))).status).toBe(404)
    expect((await dismissal.POST(request('POST', {}))).status).toBe(400)
    expect((await dismissal.DELETE(request('DELETE', 'sintetico'))).status).toBe(400)
  })
})
