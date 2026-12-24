/** Erros de regra da captura (FC2-F2-03), com código estável para rotas, bot e MCP. */

export type CaptureErrorCategory = 'INVALID' | 'NOT_FOUND' | 'CONFLICT'

const CATEGORY_BY_CODE = {
  CAPTURE_INVALID_INPUT: 'INVALID',
  CAPTURE_INSTALLMENTS_REQUIRE_CARD: 'INVALID',
  CAPTURE_INSTALLMENT_TOO_SMALL: 'INVALID',
  CAPTURE_CATEGORY_TYPE_MISMATCH: 'INVALID',
  CAPTURE_TRANSFER_TO_CARD_USE_PAYMENT: 'INVALID',
  CAPTURE_CARD_REFUND_UNSUPPORTED: 'INVALID',
  CAPTURE_CARD_INCOME_UNSUPPORTED: 'INVALID',
  CAPTURE_CARD_NOT_CONFIGURED: 'INVALID',
  CAPTURE_ACCOUNT_NOT_FOUND: 'NOT_FOUND',
  CAPTURE_CATEGORY_NOT_FOUND: 'NOT_FOUND',
  CAPTURE_NOT_FOUND: 'NOT_FOUND',
  CAPTURE_ACCOUNT_ARCHIVED: 'CONFLICT',
  CAPTURE_UNDO_EXPIRED: 'CONFLICT',
  CAPTURE_UNDO_NOT_ALLOWED: 'CONFLICT',
} as const satisfies Record<string, CaptureErrorCategory>

export type CaptureErrorCode = keyof typeof CATEGORY_BY_CODE

export class CaptureError extends Error {
  readonly code: CaptureErrorCode
  readonly category: CaptureErrorCategory

  constructor(code: CaptureErrorCode, message: string) {
    super(message)
    this.name = 'CaptureError'
    this.code = code
    this.category = CATEGORY_BY_CODE[code]
  }
}
