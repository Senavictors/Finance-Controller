import { NextResponse } from 'next/server'
import { withPeriodGateHttp } from '@/server/modules/ledger'
import { requireAuth } from '@/server/auth'
import { mapErrorToHttp as mapCardsErrorToHttp } from '@/server/modules/cards/http/error-response'
import { CaptureError, type CaptureErrorCategory } from '../domain/errors'

const STATUS_BY_CATEGORY: Record<CaptureErrorCategory, number> = {
  INVALID: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
}

/** `CaptureError` aqui; cartões, ledger, Zod, JSON e sessão pelos mapeadores dos módulos. */
export function mapErrorToHttp(error: unknown): { status: number; body: unknown } {
  if (error instanceof CaptureError) {
    return {
      status: STATUS_BY_CATEGORY[error.category],
      body: { error: error.message, code: error.code },
    }
  }
  return mapCardsErrorToHttp(error)
}

/** Casca fina das rotas de captura: sessão -> handler (Zod -> use-case -> JSON) -> erros. */
export async function captureRoute(
  handler: (ctx: { userId: string }) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    return await withPeriodGateHttp(() => handler({ userId }))
  } catch (error) {
    const { status, body } = mapErrorToHttp(error)
    if (status === 500) {
      console.error('[capture] erro inesperado:', error instanceof Error ? error.name : 'unknown')
    }
    return NextResponse.json(body, { status })
  }
}
