/**
 * Códigos estáveis de erro do orçamento (contrato público: UI, bot e MCP dependem deles).
 * A categoria define o status HTTP (INVALID 400, NOT_FOUND 404, CONFLICT 409).
 */
export const BUDGET_ERROR_CODES = [
  'BUDGET_INVALID_INPUT',
  'BUDGET_LINE_NOT_FOUND',
  'BUDGET_CATEGORY_NOT_FOUND',
  'BUDGET_DUPLICATE_LINE',
] as const

export type BudgetErrorCode = (typeof BUDGET_ERROR_CODES)[number]
export type BudgetErrorCategory = 'INVALID' | 'NOT_FOUND' | 'CONFLICT'

const CATEGORY_BY_CODE: Record<BudgetErrorCode, BudgetErrorCategory> = {
  BUDGET_INVALID_INPUT: 'INVALID',
  BUDGET_LINE_NOT_FOUND: 'NOT_FOUND',
  BUDGET_CATEGORY_NOT_FOUND: 'NOT_FOUND',
  BUDGET_DUPLICATE_LINE: 'CONFLICT',
}

export class BudgetError extends Error {
  readonly code: BudgetErrorCode
  readonly category: BudgetErrorCategory
  readonly details?: Record<string, unknown>

  constructor(code: BudgetErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'BudgetError'
    this.code = code
    this.category = CATEGORY_BY_CODE[code]
    this.details = details
  }
}

export function isBudgetError(error: unknown): error is BudgetError {
  return error instanceof BudgetError
}
