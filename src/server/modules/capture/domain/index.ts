/** API pública do módulo `capture` (domínio puro; pode ser importado no cliente). */
export { parseQuickAdd, FALLBACK_THRESHOLD, MAX_TEXT_LENGTH } from './parse-quick-add'
export { buildAccountRefs, matchAccounts } from './accounts'
export { findAmountCandidates, parseAmountToken } from './amount'
export { resolveDate } from './dates'
export { DEFAULT_MAX_INSTALLMENTS } from './installments'
export type { AccountSource } from './accounts'
export type {
  AccountRef,
  Draft,
  DraftInstallments,
  DraftKind,
  DraftWarning,
  FieldKey,
  ParseContext,
  TokenSpan,
  WarningCode,
} from './types'
