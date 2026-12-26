/**
 * Chamadas finas às rotas de captura (`docs/api/capture.md`): mandam o corpo e devolvem a
 * resposta, com a mensagem de erro sempre em pt-BR. `status: null` é falha de rede.
 */
import { apiErrorMessage } from '@/app/(app)/lancamentos/txn-api'
import { periodFetch } from '@/lib/period-fetch'
import type { CaptureContext } from '@/server/modules/capture/application/get-capture-context'
import type { CaptureResult } from '@/server/modules/capture/application/ports'
import type { CapturePreview } from '@/server/modules/capture/domain/preview'
import type { MerchantMemoryList } from '@/server/modules/merchants/application/list-merchant-memory'

import type { CaptureBody, PreviewBody } from './capture-state'

export type CaptureApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status: number | null }

const OFFLINE = 'Sem conexão. Tente novamente.'

async function call<T>(url: string, init: RequestInit): Promise<CaptureApiResult<T>> {
  try {
    const response = await periodFetch(url, init)
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: apiErrorMessage(response.status, body),
      }
    }
    if (body === null) return { ok: false, status: null, error: OFFLINE }
    return { ok: true, data: body as T }
  } catch {
    return { ok: false, status: null, error: OFFLINE }
  }
}

const post = (body: unknown, extra?: RequestInit): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
  ...extra,
})

export const fetchCaptureContext = () =>
  call<CaptureContext>('/api/capture/context', { cache: 'no-store' })

export const fetchMerchantMemory = () =>
  call<MerchantMemoryList>('/api/merchants/memory', { cache: 'no-store' })

/** `keepalive`: o lançamento precisa chegar mesmo se o app for para o fundo. */
export const saveCapture = (body: CaptureBody & { clientRequestId: string }) =>
  call<CaptureResult>('/api/capture', post(body, { keepalive: true }))

export const previewCaptureDraft = (body: PreviewBody, signal?: AbortSignal) =>
  call<CapturePreview>('/api/capture/preview', post(body, { signal }))

export const undoCapture = (undoToken: string) =>
  call<{ transactionIds: string[] }>('/api/capture/undo', post({ undoToken }))
