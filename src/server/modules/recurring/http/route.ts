import { NextResponse } from 'next/server'
import { requireAuth, requireCronSecret } from '@/server/auth'
import { mapErrorToHttp, withPeriodGateHttp } from '@/server/modules/ledger'
import { isRecurringError, RecurringError, type RecurringErrorCategory } from '../domain/errors'

const STATUS_BY_CATEGORY: Record<RecurringErrorCategory, number> = {
  INVALID: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    throw new RecurringError('RECURRING_INVALID_INPUT', 'Corpo da requisição não é um JSON válido.')
  }
}

function errorResponse(error: unknown): NextResponse {
  if (isRecurringError(error)) {
    return NextResponse.json(
      { error: error.message, code: error.code, details: error.details },
      { status: STATUS_BY_CATEGORY[error.category] },
    )
  }
  const { status, body } = mapErrorToHttp(error)
  if (status === 500) {
    console.error('[recurring] erro inesperado:', error instanceof Error ? error.name : 'unknown')
  }
  return NextResponse.json(body, { status })
}

/** `requireAuth()` -> handler (Zod -> use-case -> JSON) -> erros mapeados. */
export async function recurringRoute(
  handler: (ctx: { userId: string }) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    return await withPeriodGateHttp(() => handler({ userId }))
  } catch (error) {
    return errorResponse(error)
  }
}

/** Rotas de cron: sem sessão, só `Authorization: Bearer <CRON_SECRET>` (fail closed). */
export async function cronRoute(
  request: Request,
  handler: () => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    requireCronSecret(request)
    return await handler()
  } catch (error) {
    return errorResponse(error)
  }
}
