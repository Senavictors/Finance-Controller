import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { REQUEST_ID, USER, makeCaptureEnv } from '../application/test-helpers'

// Sessão e wiring Prisma são mockados; as rotas rodam de verdade sobre o ambiente em memória.
const state: { env: ReturnType<typeof makeCaptureEnv>; userId: string | null } = {
  env: undefined as never,
  userId: USER,
}

vi.mock('@/server/auth', () => ({
  requireAuth: async () => {
    if (!state.userId) {
      const error = new Error('Unauthorized')
      error.name = 'AuthError'
      throw error
    }
    return { userId: state.userId, sessionId: 's1' }
  },
}))

vi.mock('@/server/modules/capture/service', () => ({
  getCaptureService: () => state.env.capture,
}))

const capture = await import('@/app/api/capture/route')
const preview = await import('@/app/api/capture/preview/route')
const undo = await import('@/app/api/capture/undo/route')
const context = await import('@/app/api/capture/context/route')

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

const body = {
  clientRequestId: REQUEST_ID,
  kind: 'EXPENSE',
  amountCents: 240_000,
  installments: { count: 10 },
  description: 'Compra',
  accountId: 'card',
  date: '2026-10-05',
}

beforeEach(() => {
  state.env = makeCaptureEnv()
  state.userId = USER
})

describe('rotas de captura', () => {
  it('401 sem sessão em todas', async () => {
    state.userId = null
    const responses = [
      await capture.POST(post('/api/capture', body)),
      await preview.POST(post('/api/capture/preview', body)),
      await undo.POST(post('/api/capture/undo', { undoToken: REQUEST_ID })),
      await context.GET(),
    ]
    for (const response of responses) expect(response.status).toBe(401)
  })

  it('201 na criação, 200 na duplicata e desfazer', async () => {
    const created = await capture.POST(post('/api/capture', body))
    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({
      statement: { key: '2026-10', dueDate: '2026-10-17' },
      duplicate: false,
    })
    const again = await capture.POST(post('/api/capture', body))
    expect(again.status).toBe(200)
    expect((await again.json()).duplicate).toBe(true)

    const undone = await undo.POST(post('/api/capture/undo', { undoToken: REQUEST_ID }))
    expect(undone.status).toBe(200)
    expect((await undone.json()).transactionIds).toHaveLength(10)
    const missing = await undo.POST(post('/api/capture/undo', { undoToken: REQUEST_ID }))
    expect(missing.status).toBe(404)
    expect((await missing.json()).code).toBe('CAPTURE_NOT_FOUND')
  })

  it('preview aceita corpo sem identificador e sem descrição', async () => {
    const partial = { ...body, clientRequestId: undefined, description: undefined }
    const response = await preview.POST(post('/api/capture/preview', partial))
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.schedule).toHaveLength(10)
    expect(result.statement.dueDate).toBe('2026-10-17')
  })

  it('context', async () => {
    const response = await context.GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ today: '2026-10-05', maxInstallments: 24 })
  })

  it.each([
    { ...body, clientRequestId: 'abc' },
    { ...body, amountCents: 1.5 },
    { ...body, installments: { count: 25 } },
    { ...body, date: '2026-02-30' },
    { ...body, kind: 'TRANSFER', installments: null },
    { ...body, kind: 'TRANSFER', installments: null, toAccountId: 'card' },
    { ...body, isRefund: true },
  ])('400 de validação', async (invalid) => {
    const response = await capture.POST(post('/api/capture', invalid))
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('VALIDATION_FAILED')
  })

  it('JSON inválido, erro de domínio e erro inesperado', async () => {
    const broken = await capture.POST(post('/api/capture', '{nope'))
    expect(broken.status).toBe(400)
    expect((await broken.json()).code).toBe('INVALID_JSON')

    const archived = await capture.POST(
      post('/api/capture', { ...body, accountId: 'old', installments: null }),
    )
    expect(archived.status).toBe(409)
    expect((await archived.json()).code).toBe('CAPTURE_ACCOUNT_ARCHIVED')

    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(state.env.capture, 'createFromDraft').mockRejectedValueOnce(new Error('segredo'))
    const failed = await capture.POST(post('/api/capture', body))
    expect(failed.status).toBe(500)
    expect(JSON.stringify(await failed.json())).not.toContain('segredo')
  })
})
