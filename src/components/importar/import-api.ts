/**
 * Envio do arquivo para `POST /api/imports`. Nada aqui é registrado em log, guardado no
 * navegador ou colocado na URL: arquivo e senha só viajam no corpo multipart.
 */
import { PERIOD_HEADER, periodFetch } from '@/lib/period-fetch'
import type { CsvMapping, ImportKind, ImportResult } from './api-types'

export interface ImportRequest {
  file: Blob & { name: string }
  accountId: string
  dryRun: boolean
  kind?: ImportKind | null
  password?: string
  mapping?: CsvMapping | null
  forceDuplicates?: string[]
  /** Conta da outra ponta escolhida para linhas sem par. */
  transferAccounts?: Array<{
    externalId: string
    account: string
    convertTransactionId?: string
    separate?: boolean
  }>
  /** Grava também o que cai em período já conferido. */
  allowReconciledPeriod?: boolean
}

export type ImportFailure = {
  ok: false
  code: string
  /** Frase do servidor, quando veio. */
  message?: string
  details?: unknown
}

export type ImportOutcome = { ok: true; data: ImportResult } | ImportFailure

export function buildImportForm(request: ImportRequest): FormData {
  const form = new FormData()
  form.append('file', request.file, request.file.name)
  form.append('accountId', request.accountId)
  form.append('dryRun', request.dryRun ? 'true' : 'false')
  if (request.kind) form.append('kind', request.kind)
  if (request.password) form.append('password', request.password)
  if (request.mapping) form.append('mapping', JSON.stringify(request.mapping))
  if (request.forceDuplicates?.length) {
    form.append('forceDuplicates', JSON.stringify(request.forceDuplicates))
  }
  if (request.transferAccounts?.length) {
    form.append('transferAccounts', JSON.stringify(request.transferAccounts))
  }
  return form
}

function codeForStatus(status: number): string {
  if (status === 401) return 'UNAUTHORIZED'
  if (status === 413) return 'FILE_TOO_LARGE'
  if (status === 429) return 'RATE_LIMITED'
  return 'INTERNAL_ERROR'
}

/** Cancelamento (`AbortController`) também volta como `NETWORK`; quem cancelou ignora a resposta. */
export async function sendImport(
  request: ImportRequest,
  signal?: AbortSignal,
): Promise<ImportOutcome> {
  try {
    const response = await periodFetch('/api/imports', {
      method: 'POST',
      ...(request.allowReconciledPeriod ? { headers: { [PERIOD_HEADER]: 'true' } } : {}),
      body: buildImportForm(request),
      signal,
    })
    const data: unknown = await response.json().catch(() => null)
    const body = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
    if (response.ok) {
      return 'counts' in body
        ? { ok: true, data: body as unknown as ImportResult }
        : { ok: false, code: 'INTERNAL_ERROR' }
    }
    return {
      ok: false,
      code: typeof body.code === 'string' ? body.code : codeForStatus(response.status),
      message: typeof body.error === 'string' ? body.error : undefined,
      details: body.details,
    }
  } catch {
    return { ok: false, code: 'NETWORK' }
  }
}
