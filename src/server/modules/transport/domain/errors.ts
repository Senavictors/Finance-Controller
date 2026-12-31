export type TransportErrorCode =
  | 'TRANSPORT_INVALID_INPUT'
  | 'TRANSPORT_TXN_NOT_FOUND'
  | 'TRANSPORT_NOT_TRANSPORT'

/** Erro de negócio do transporte; a mensagem é segura para mostrar ao dono. */
export class TransportError extends Error {
  constructor(
    readonly code: TransportErrorCode,
    message: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message)
    this.name = 'TransportError'
  }
}

export const isTransportError = (error: unknown): error is TransportError =>
  error instanceof TransportError
