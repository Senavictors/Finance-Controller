export const IMPORT_ERROR_CODES = [
  'IMPORT_INVALID_SOURCE',
  'IMPORT_EMPTY',
  'IMPORT_TOO_LARGE',
  'IMPORT_INVALID_CATEGORY',
  'IMPORT_BATCH_NOT_FOUND',
  'IMPORT_NOT_UNDOABLE',
  'IMPORT_INVALID_TRANSFER_ACCOUNT',
] as const
export type ImportErrorCode = (typeof IMPORT_ERROR_CODES)[number]

/** Erro de regra da importação, com código estável (UI, script e MCP dependem dele). */
export class ImportError extends Error {
  readonly code: ImportErrorCode

  constructor(code: ImportErrorCode, message: string) {
    super(message)
    this.name = 'ImportError'
    this.code = code
  }
}

export function isImportError(error: unknown): error is ImportError {
  return error instanceof ImportError
}
