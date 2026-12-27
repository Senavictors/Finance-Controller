/**
 * API pública do módulo `ledger` para OUTROS módulos de servidor (contas, cartões, renda,
 * dívidas, importação...). Importe só daqui (`@/server/modules/ledger`), de `./service`
 * (instância ligada ao Prisma) ou, em testes, de `./testing`. Importar `ledger/application`,
 * `ledger/infra`, `ledger/domain` ou `ledger/http` de fora do módulo é barrado por
 * `tests/guards/ledger-boundaries.ts`.
 *
 * Este arquivo não importa `@/server/db`: é seguro em testes de aplicação com repositório em
 * memória. Documentação e exemplos: `docs/domain/ledger.md` ("API para módulos consumidores").
 */

// ---- fábrica e unit of work -----------------------------------------------------------
export { createLedgerService, type LedgerService } from './application/ledger-service'
export { runInTransaction, type LedgerUnitOfWork } from './application/unit-of-work'
export type {
  LedgerContext,
  LedgerDeps,
  LedgerMutationEvent,
  LedgerRepository,
  ReviewStatePatch,
  TransactionHandle,
  TransactionOptions,
  TxnListFilter,
  TxnPage,
} from './application/ports'

// ---- vínculo de estorno e reembolso (FC2-EX-22) ----------------------------------------
export type {
  ApplyRefundsInput,
  ApplyRefundsResult,
  ExpenseRefundSummary,
  LinkRefundResult,
  LinkedRefundEntry,
  OpenReimbursement,
  RefundLine,
  RefundLinks,
  RefundPartLine,
  RefundSuggestions,
  RefundTargetLine,
  SetRefundPartsResult,
  SuggestRefundsInput,
  UnlinkRefundResult,
} from './application/refund-links'
export { hasRefundAllocations } from './application/refund-linked'
export type { RefundAllocationFilter, RefundAllocationRow } from './application/ports'
export type { RefundPart } from '@/server/modules/reports/domain/refund'
export { REFUND_MATCH_WINDOW_DAYS } from '@/server/modules/reports/domain/refund-match'

// ---- trava por período conferido (FC2-EX-19) -------------------------------------------
export {
  asPeriodRoutine,
  outsidePeriodLock,
  periodAllowed,
  runWithPeriodGate,
  type PeriodGateResult,
} from './application/period-gate'
export { countsInPeriodLock, type PeriodImpact } from './domain/period-lock'
export { PERIOD_HEADER, withPeriodGateHttp } from './http/period-gate'

// ---- conferência de saldo (FC2-F1-04) ------------------------------------------------
export {
  createReconciliationService,
  type ReconciliationService,
} from './application/reconciliation-service'
export { comparableBalance } from './domain/reconciliation'
export type { BalanceAsOf } from './application/get-balance-as-of'
export type { FindSuspectsInput, SuspectsResult } from './application/find-suspects'
export type {
  UndoReconciliationInput,
  UndoReconciliationResult,
} from './application/undo-reconciliation'
export type { ReconciliationSuspect, SuspectKind } from './domain/suspects'
export type {
  ReconcileAccountInput,
  ReconciliationPreview,
  ReconciliationResult,
} from './application/reconcile-account'
export type {
  ReconciliationRecord,
  ReconciliationRepository,
  ReconciliationStatus,
} from './application/reconciliation-ports'

// ---- handle transacional (repositórios de outros módulos) ----------------------------
export {
  memoryTxOf,
  onRollback,
  prismaClientOf,
  type ConsumerTransactionClient,
  type InMemoryTransactionHandle,
} from './infra/transaction-handle'

// ---- entradas e resultados dos use-cases ----------------------------------------------
export type {
  CreateTransactionInput,
  CreateTransactionResult,
} from './application/create-transaction'
export type { CreateTransferInput, CreateTransferResult } from './application/create-transfer'
export type { DeleteTransactionResult } from './application/delete-transaction'
export type { ListTransactionsInput } from './application/get-position'
export type { MutationResult } from './application/shared'
export type { SetTransactionLinksOptions, SetTransactionLinksResult } from './application/set-links'
export type {
  UpdateTransactionInput,
  UpdateTransactionOptions,
  UpdateTransactionResult,
} from './application/update-transaction'
export type {
  UpsertPlannedAction,
  UpsertPlannedInput,
  UpsertPlannedResult,
} from './application/upsert-planned'

// ---- tradução de erros para HTTP (rotas e handlers de outros módulos) ---------------------
export { mapErrorToHttp, type HttpErrorMapping } from './http/error-response'

// ---- domínio: tipos, erros e códigos estáveis ----------------------------------------
export {
  STATEMENT_KEY_PATTERN,
  isRequestKey,
  requestAlias,
  type TxnLinksInput,
} from './domain/links'
export { OPENING_DEBT_TAG, isReservedTag } from './domain/tags'
export {
  LEDGER_ERROR_CODES,
  LedgerError,
  TXN_LINK_FIELDS,
  isLedgerError,
  type AccountKind,
  type AccountPosition,
  type Buckets,
  type CategorySource,
  type LedgerErrorCode,
  type LedgerTxn,
  type LedgerWarning,
  type ReviewState,
  type TransferKind,
  type TxnKind,
  type TxnLinks,
  type TxnSource,
  type TxnStatus,
} from './domain/types'
