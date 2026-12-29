/**
 * Chamadas finas às rotas `/api/transactions/[id]`: a tela só manda o corpo e mostra a
 * resposta, com a mensagem de erro sempre em pt-BR.
 */
import { ptMessage } from '@/lib/api-errors'
import { periodFetch, type PeriodContext } from '@/lib/period-fetch'
import type { TransactionDto } from '@/server/modules/ledger/http/dto'
import type { RefundLinkDto } from '@/server/modules/ledger/http/refund-route'

import type { TxnPatchBody } from './txn-edit'

export type TxnApiResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: string; details?: unknown }

const OFFLINE = 'Sem conexão. Tente novamente.'
const GENERIC = 'Não foi possível concluir. Tente novamente.'

/** Mensagem exibível a partir do status e do corpo `{ error, code, details? }` da API. */
export function apiErrorMessage(status: number, body: unknown): string {
  const data = (body ?? {}) as {
    error?: unknown
    code?: unknown
    details?: Record<string, string[] | undefined>
  }
  if (status === 401) return 'Sua sessão expirou. Entre de novo.'
  if (data.code === 'VALIDATION_FAILED') {
    const messages = Object.values(data.details ?? {}).flatMap((list) =>
      (list ?? []).map(ptMessage),
    )
    return messages.length > 0 ? messages.join('. ') : 'Confira os campos e tente de novo.'
  }
  // Erros de domínio do ledger já vêm em pt-BR; 500 e afins não.
  if (status >= 400 && status < 500 && typeof data.error === 'string') return data.error
  return GENERIC
}

const url = (id: string) => `/api/transactions/${encodeURIComponent(id)}`

async function call(
  target: string,
  init: RequestInit,
  context?: PeriodContext,
): Promise<{ status: number; ok: boolean; body: unknown } | null> {
  try {
    const response = await periodFetch(target, init, context)
    const body: unknown = await response.json().catch(() => ({}))
    return { status: response.status, ok: response.ok, body }
  } catch {
    return null
  }
}

export async function fetchTxn(
  id: string,
  signal?: AbortSignal,
): Promise<TxnApiResult<TransactionDto>> {
  const response = await call(url(id), { signal, cache: 'no-store' })
  if (!response) return { ok: false, error: OFFLINE }
  if (!response.ok) return { ok: false, error: apiErrorMessage(response.status, response.body) }
  return { ok: true, data: (response.body as { transaction: TransactionDto }).transaction }
}

const linkUrl = (id: string) => `${url(id)}/refund-link`

export async function fetchRefundLink(
  id: string,
  search: string | null,
  signal?: AbortSignal,
): Promise<TxnApiResult<RefundLinkDto>> {
  const query = search === null ? '' : `?candidatos=1&q=${encodeURIComponent(search)}`
  const response = await call(`${linkUrl(id)}${query}`, { signal, cache: 'no-store' })
  if (!response) return { ok: false, error: OFFLINE }
  if (!response.ok) return { ok: false, error: apiErrorMessage(response.status, response.body) }
  return { ok: true, data: response.body as RefundLinkDto }
}

async function writeRefundLink(target: string, init: RequestInit): Promise<TxnApiResult> {
  const response = await call(target, init)
  if (!response) return { ok: false, error: OFFLINE }
  if (!response.ok) return { ok: false, error: apiErrorMessage(response.status, response.body) }
  return { ok: true, data: null }
}

/** Liga o gasto; no reembolso, cria ou altera a parte dele. */
export function saveRefundLink(
  id: string,
  expenseId: string,
  amountCents?: number,
): Promise<TxnApiResult> {
  return writeRefundLink(linkUrl(id), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expenseId, amountCents }),
  })
}

/** Sem `expenseId`, remove todos os vínculos. */
export function deleteRefundLink(id: string, expenseId?: string): Promise<TxnApiResult> {
  const query = expenseId ? `?expenseId=${encodeURIComponent(expenseId)}` : ''
  return writeRefundLink(`${linkUrl(id)}${query}`, { method: 'DELETE' })
}

export async function patchTxn(id: string, body: TxnPatchBody): Promise<TxnApiResult> {
  const response = await call(url(id), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response) return { ok: false, error: OFFLINE }
  if (!response.ok) {
    const { details } = response.body as { details?: unknown }
    return {
      ok: false,
      error: apiErrorMessage(response.status, response.body),
      ...(details ? { details } : {}),
    }
  }
  return { ok: true, data: null }
}

/** `keepalive`: a exclusão adiada precisa chegar mesmo se a página estiver saindo. */
export async function deleteTxn(id: string, subject?: string): Promise<TxnApiResult> {
  const response = await call(
    url(id),
    { method: 'DELETE', keepalive: true },
    subject ? { subject, confirmLabel: 'Excluir mesmo assim' } : undefined,
  )
  if (!response) return { ok: false, error: OFFLINE }
  // 404: já não existe, que é o resultado pedido.
  if (response.ok || response.status === 404) return { ok: true, data: null }
  return { ok: false, error: apiErrorMessage(response.status, response.body) }
}
