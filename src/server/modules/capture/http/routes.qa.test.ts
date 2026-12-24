/** Status HTTP das recusas (revisão de QA, FC2-F2-03). Dados sintéticos. */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { REQUEST_ID, USER, makeCaptureEnv } from '../application/test-helpers'

const state: { env: ReturnType<typeof makeCaptureEnv> } = { env: undefined as never }

vi.mock('@/server/auth', () => ({
  requireAuth: async () => ({ userId: USER, sessionId: 's1' }),
}))
vi.mock('@/server/modules/capture/service', () => ({
  getCaptureService: () => state.env.capture,
}))

const capture = await import('@/app/api/capture/route')
const preview = await import('@/app/api/capture/preview/route')
const undo = await import('@/app/api/capture/undo/route')

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/capture', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })

const body = {
  clientRequestId: REQUEST_ID,
  kind: 'EXPENSE',
  amountCents: 1000,
  description: 'Compra',
  accountId: 'chk',
  date: '2026-10-05',
}

const answer = async (response: Response) => [response.status, (await response.json()).code]

beforeEach(() => {
  state.env = makeCaptureEnv()
})

describe('QA: rotas de captura', () => {
  it.each([
    [404, 'CAPTURE_ACCOUNT_NOT_FOUND', { accountId: 'other-chk' }],
    [404, 'CAPTURE_CATEGORY_NOT_FOUND', { categoryId: 'foreign' }],
    [400, 'CAPTURE_CATEGORY_TYPE_MISMATCH', { categoryId: 'pay' }],
    [400, 'CAPTURE_INSTALLMENTS_REQUIRE_CARD', { installments: { count: 2 } }],
    [400, 'CAPTURE_CARD_NOT_CONFIGURED', { accountId: 'loose' }],
    [400, 'VALIDATION_FAILED', { description: '   ' }],
    [400, 'VALIDATION_FAILED', { amountCents: 2_000_000_001 }],
  ])('%i %s', async (status, code, overrides) => {
    expect(await answer(await capture.POST(post({ ...body, ...overrides })))).toEqual([
      status,
      code,
    ])
  })

  it('JSON quebrado no preview e no desfazer; corpo nulo', async () => {
    expect(await answer(await preview.POST(post('{x')))).toEqual([400, 'INVALID_JSON'])
    expect(await answer(await undo.POST(post('{x')))).toEqual([400, 'INVALID_JSON'])
    expect(await answer(await capture.POST(post('null')))).toEqual([400, 'VALIDATION_FAILED'])
  })

  it('409 no desfazer fora do prazo', async () => {
    await capture.POST(post(body))
    state.env.advance(10 * 60 * 1000 + 1)
    expect(await answer(await undo.POST(post({ undoToken: REQUEST_ID })))).toEqual([
      409,
      'CAPTURE_UNDO_EXPIRED',
    ])
  })
})
