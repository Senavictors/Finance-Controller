/** Códigos estáveis de erro de metas (contrato público: UI, bot e MCP dependem deles). */
export const GOAL_ERROR_CODES = [
  'GOAL_INVALID_INPUT',
  'GOAL_INVALID_ORDER',
  'GOAL_NOT_FOUND',
  'GOAL_ACCOUNT_NOT_FOUND',
  'GOAL_LOAN_NOT_FOUND',
  'GOAL_CATEGORY_NOT_FOUND',
  'INSUFFICIENT_SAVED',
  'GOAL_NOT_ACTIVE',
  'GOAL_DERIVED_VALUE',
  'GOAL_NOT_WISH',
] as const
export type GoalErrorCode = (typeof GOAL_ERROR_CODES)[number]

export type GoalErrorCategory = 'INVALID' | 'NOT_FOUND' | 'CONFLICT'

const CATEGORY_BY_CODE: Record<GoalErrorCode, GoalErrorCategory> = {
  GOAL_INVALID_INPUT: 'INVALID',
  GOAL_INVALID_ORDER: 'INVALID',
  GOAL_NOT_FOUND: 'NOT_FOUND',
  GOAL_ACCOUNT_NOT_FOUND: 'NOT_FOUND',
  GOAL_LOAN_NOT_FOUND: 'NOT_FOUND',
  GOAL_CATEGORY_NOT_FOUND: 'NOT_FOUND',
  INSUFFICIENT_SAVED: 'CONFLICT',
  GOAL_NOT_ACTIVE: 'CONFLICT',
  GOAL_DERIVED_VALUE: 'CONFLICT',
  GOAL_NOT_WISH: 'CONFLICT',
}

export class GoalError extends Error {
  readonly code: GoalErrorCode
  readonly category: GoalErrorCategory
  readonly details?: Record<string, unknown>

  constructor(code: GoalErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'GoalError'
    this.code = code
    this.category = CATEGORY_BY_CODE[code]
    this.details = details
  }
}

export function isGoalError(error: unknown): error is GoalError {
  return error instanceof GoalError
}
