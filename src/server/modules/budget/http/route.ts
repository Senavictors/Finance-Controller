import { NextResponse } from 'next/server'
import { requireAuth } from '@/server/auth'
import { mapErrorToHttp } from '@/server/modules/ledger'
import { calendarDayInZone } from '../domain/cycle'
import { BudgetError, isBudgetError, type BudgetErrorCategory } from '../domain/errors'

/** Lê o corpo JSON; inválido vira `BUDGET_INVALID_INPUT` (400). */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    throw new BudgetError('BUDGET_INVALID_INPUT', 'Corpo da requisição não é um JSON válido.')
  }
}

const STATUS_BY_CATEGORY: Record<BudgetErrorCategory, number> = {
  INVALID: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
}

export function mapBudgetErrorToHttp(error: unknown): {
  status: number
  body: { error: string; code: string; details?: unknown }
} {
  if (isBudgetError(error)) {
    return {
      status: STATUS_BY_CATEGORY[error.category],
      body: { error: error.message, code: error.code, details: error.details },
    }
  }
  return mapErrorToHttp(error)
}

/**
 * Casca fina das rotas de orçamento: `requireAuth()` -> handler (Zod -> use-case -> JSON) ->
 * erros mapeados. `today` é o dia de São Paulo do instante da requisição.
 */
export async function budgetRoute(
  handler: (ctx: { userId: string; today: string }) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    return await handler({ userId, today: calendarDayInZone(new Date()) })
  } catch (error) {
    const { status, body } = mapBudgetErrorToHttp(error)
    if (status === 500) {
      console.error('[budget] erro inesperado:', error instanceof Error ? error.name : 'unknown')
    }
    return NextResponse.json(body, { status })
  }
}
