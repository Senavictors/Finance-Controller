import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchCaptureContext, saveCapture, undoCapture } from './capture-api'
import type { CaptureBody } from './capture-state'

const body: CaptureBody & { clientRequestId: string } = {
  clientRequestId: '00000000-0000-4000-8000-000000000001',
  kind: 'EXPENSE',
  isRefund: false,
  amountCents: 4590,
  installments: null,
  description: 'mercado',
  accountId: 'nu',
  toAccountId: null,
  categoryId: null,
  date: '2026-03-09',
  tags: [],
  source: 'QUICKADD',
  rawText: 'mercado 45,90 nubank ontem',
  userLockedFields: [],
}

function mockFetch(status: number, payload: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const sent = (fetchMock: ReturnType<typeof mockFetch>) => {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  return { url, method: init.method, body: JSON.parse(init.body as string) }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('capture-api', () => {
  it('salvar chama POST /api/capture com o corpo certo', async () => {
    const fetchMock = mockFetch(201, { undoToken: body.clientRequestId })
    const result = await saveCapture(body)
    expect(result.ok).toBe(true)
    expect(sent(fetchMock)).toEqual({ url: '/api/capture', method: 'POST', body })
  })

  it('desfazer chama /api/capture/undo com o token', async () => {
    const fetchMock = mockFetch(200, { transactionIds: ['t1'] })
    await undoCapture(body.clientRequestId)
    expect(sent(fetchMock)).toEqual({
      url: '/api/capture/undo',
      method: 'POST',
      body: { undoToken: body.clientRequestId },
    })
  })

  it('propaga a mensagem de erro da API', async () => {
    mockFetch(400, { error: 'Entrada em cartão não é aceita', code: 'CAPTURE_X' })
    expect(await saveCapture(body)).toEqual({
      ok: false,
      status: 400,
      error: 'Entrada em cartão não é aceita',
    })
  })

  it('falha de rede não lança', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network')
      }),
    )
    expect(await fetchCaptureContext()).toEqual({
      ok: false,
      status: null,
      error: 'Sem conexão. Tente novamente.',
    })
  })
})
