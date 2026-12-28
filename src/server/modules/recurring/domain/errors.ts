/** Códigos estáveis de erro do módulo `recurring` (contrato público da API). */
export const RECURRING_ERROR_CODES = {
  RECURRING_INVALID_INPUT: 'INVALID',
  RECURRING_INVALID_RRULE: 'INVALID',
  RECURRING_SERIES_NOT_FOUND: 'NOT_FOUND',
  RECURRING_ACCOUNT_NOT_FOUND: 'NOT_FOUND',
  RECURRING_REF_NOT_FOUND: 'NOT_FOUND',
  RECURRING_TXN_NOT_FOUND: 'NOT_FOUND',
  RECURRING_SUGGESTION_NOT_FOUND: 'NOT_FOUND',
  RECURRING_ACCOUNT_ARCHIVED: 'CONFLICT',
  RECURRING_NOT_PLANNED: 'CONFLICT',
  RECURRING_USE_INCOME_CONFIRM: 'CONFLICT',
  RECURRING_MATCH_NOT_ALLOWED: 'CONFLICT',
} as const

export type RecurringErrorCode = keyof typeof RECURRING_ERROR_CODES
export type RecurringErrorCategory = (typeof RECURRING_ERROR_CODES)[RecurringErrorCode]

export class RecurringError extends Error {
  readonly code: RecurringErrorCode
  readonly category: RecurringErrorCategory
  readonly details?: Record<string, unknown>

  constructor(code: RecurringErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'RecurringError'
    this.code = code
    this.category = RECURRING_ERROR_CODES[code]
    this.details = details
  }
}

export function isRecurringError(error: unknown): error is RecurringError {
  return error instanceof RecurringError
}
