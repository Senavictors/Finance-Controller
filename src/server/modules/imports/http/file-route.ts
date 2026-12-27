import { NextResponse } from 'next/server'
import { withPeriodGateHttp } from '@/server/modules/ledger'
import { z } from 'zod'

import { requireAuth } from '@/server/auth'

import type { ImportFileInput } from '../application/import-file'
import { isImportError, type ImportErrorCode } from '../domain/errors'
import {
  FileImportError,
  IMPORT_FILE_KINDS,
  MAX_IMPORT_FILE_BYTES,
  isFileImportError,
  type FileImportErrorCode,
} from '../domain/file/types'

/** Folga do multipart (limites, nomes de campo, mapeamento) sobre o tamanho do arquivo. */
const BODY_OVERHEAD_BYTES = 64 * 1024

const STATUS_BY_CODE: Partial<Record<FileImportErrorCode, number>> = {
  FILE_TOO_LARGE: 413,
  ACCOUNT_NOT_FOUND: 404,
  FILE_EMPTY: 400,
  MAPPING_INVALID: 400,
}

const IMPORT_STATUS: Partial<Record<ImportErrorCode, number>> = {
  IMPORT_TOO_LARGE: 413,
  IMPORT_BATCH_NOT_FOUND: 404,
  IMPORT_NOT_UNDOABLE: 409,
}

const fieldsSchema = z.object({
  accountId: z.string().min(1).max(64),
  kind: z.enum(IMPORT_FILE_KINDS).optional(),
  password: z.string().max(64).optional(),
  dryRun: z.enum(['true', 'false']).optional(),
})

const forcedSchema = z.array(z.string().min(1).max(300)).max(2000).optional()

const transferSchema = z
  .array(
    z.object({
      externalId: z.string().min(1).max(300),
      account: z.string().min(1).max(64),
      convertTransactionId: z.string().min(1).max(100).optional(),
      separate: z.boolean().optional(),
    }),
  )
  .max(100)
  .optional()

const tooLarge = () =>
  new FileImportError('FILE_TOO_LARGE', 'Arquivo maior que 4 MB. Exporte um período menor.')

function text(form: FormData, name: string): string | undefined {
  const value = form.get(name)
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Lê o `multipart/form-data` da importação para a memória. O arquivo nunca é gravado em disco;
 * o nome original é descartado aqui.
 */
export async function readImportRequest(request: Request): Promise<ImportFileInput> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_IMPORT_FILE_BYTES + BODY_OVERHEAD_BYTES) throw tooLarge()

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    throw new FileImportError('FILE_EMPTY', 'Envie o arquivo em um formulário multipart.')
  }
  const file = form.get('file')
  if (!(file instanceof Blob)) throw new FileImportError('FILE_EMPTY', 'Escolha um arquivo.')
  if (file.size > MAX_IMPORT_FILE_BYTES) throw tooLarge()

  const fields = fieldsSchema.parse({
    accountId: text(form, 'accountId'),
    kind: text(form, 'kind'),
    password: text(form, 'password'),
    dryRun: text(form, 'dryRun'),
  })

  let mapping: unknown
  const rawMapping = text(form, 'mapping')
  if (rawMapping !== undefined) {
    try {
      mapping = JSON.parse(rawMapping)
    } catch {
      throw new FileImportError('MAPPING_INVALID', 'O mapeamento das colunas não é um JSON válido.')
    }
  }

  let forced: unknown
  const rawForced = text(form, 'forceDuplicates')
  if (rawForced !== undefined) {
    try {
      forced = JSON.parse(rawForced)
    } catch {
      forced = null
    }
  }

  let transfers: unknown
  const rawTransfers = text(form, 'transferAccounts')
  if (rawTransfers !== undefined) {
    try {
      transfers = JSON.parse(rawTransfers)
    } catch {
      transfers = null
    }
  }

  return {
    forceDuplicates: forcedSchema.parse(forced),
    transferAccounts: transferSchema.parse(transfers),
    bytes: new Uint8Array(await file.arrayBuffer()),
    accountId: fields.accountId,
    kind: fields.kind,
    password: fields.password,
    mapping,
    dryRun: fields.dryRun === 'true',
  }
}

/** Erros da importação em `{ error, code, details? }`, com a mensagem em português para a tela. */
export function mapImportErrorToHttp(error: unknown): { status: number; body: object } {
  if (isFileImportError(error)) {
    return {
      status: STATUS_BY_CODE[error.code] ?? 422,
      body: { error: error.message, code: error.code, details: error.details },
    }
  }
  if (isImportError(error)) {
    return {
      status: IMPORT_STATUS[error.code] ?? 422,
      body: { error: error.message, code: error.code },
    }
  }
  if (error instanceof z.ZodError) {
    return {
      status: 400,
      body: {
        error: 'Confira a conta, o arquivo e a senha antes de enviar.',
        code: 'VALIDATION_FAILED',
      },
    }
  }
  if (error instanceof Error && error.name === 'AuthError') {
    return { status: 401, body: { error: 'Sessão expirada. Entre de novo.', code: 'UNAUTHORIZED' } }
  }
  return {
    status: 500,
    body: { error: 'Não foi possível ler o arquivo. Tente de novo.', code: 'INTERNAL_ERROR' },
  }
}

/** Casca fina da rota: sessão, handler e erro mapeado. O log nunca leva conteúdo do arquivo. */
export async function importRoute(
  handler: (ctx: { userId: string }) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    return await withPeriodGateHttp(() => handler({ userId }))
  } catch (error) {
    const { status, body } = mapImportErrorToHttp(error)
    if (status === 500) {
      console.error('[imports] erro inesperado:', error instanceof Error ? error.name : 'unknown')
    }
    return NextResponse.json(body, { status })
  }
}
