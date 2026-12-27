/**
 * API pública da conciliação (FC2-F4-04): transferências entre contas próprias e pagamentos de
 * fatura. Não importa `@/server/db`; o matching com previstos é do módulo `recurring`.
 */
export { listSuggestions } from './application/listar-sugestoes'
export { applyTransferSuggestion, applyCardPaymentSuggestion } from './application/aplicar-sugestao'
export type { MatchingDeps } from './application/ports'
export {
  TRANSFER_DAY_WINDOW,
  indicatesTransfer,
  suggestTransfers,
  suggestCardPayments,
  type CashMovement,
  type OpenStatement,
} from './domain/detect'
export { isConvertible } from './application/listar-sugestoes'
export { MatchingError } from './domain/errors'
