import { NextResponse } from 'next/server'
import { requireAuth } from '@/server/auth'
import { isCardsError } from '@/server/modules/cards'
import { isDebtError } from '@/server/modules/debts'
import { mapErrorToHttp, withPeriodGateHttp } from '@/server/modules/ledger'
import { GoalError, isGoalError } from '../domain/errors'

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    throw new GoalError('GOAL_INVALID_INPUT', 'Corpo da requisição não é um JSON válido.')
  }
}

const STATUS_BY_CATEGORY = { INVALID: 400, NOT_FOUND: 404, CONFLICT: 409 } as const

export function mapGoalErrorToHttp(error: unknown): {
  status: number
  body: { error: string; code: string; details?: unknown }
} {
  if (isGoalError(error)) {
    return {
      status: STATUS_BY_CATEGORY[error.category],
      body: { error: error.message, code: error.code, details: error.details },
    }
  }
  if (isCardsError(error) || isDebtError(error)) {
    return {
      status: STATUS_BY_CATEGORY[error.category],
      body: { error: error.message, code: error.code },
    }
  }
  return mapErrorToHttp(error)
}

/** Casca fina das rotas de metas: sessão -> handler -> erros mapeados. */
export async function goalsRoute(
  handler: (ctx: { userId: string }) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    return await withPeriodGateHttp(() => handler({ userId }))
  } catch (error) {
    const { status, body } = mapGoalErrorToHttp(error)
    if (status === 500) {
      console.error('[goals] erro inesperado:', error instanceof Error ? error.name : 'unknown')
    }
    return NextResponse.json(body, { status })
  }
}
