import { changeTransactionStatus } from './change-status'
import { createTransaction, type CreateTransactionInput } from './create-transaction'
import { createTransfer, type CreateTransferInput } from './create-transfer'
import { deleteTransaction } from './delete-transaction'
import {
  getAccountPosition,
  listAccountPositions,
  getTransaction,
  listTransactions,
  type ListTransactionsInput,
} from './get-position'
import { openAccountBalance } from './open-account-balance'
import type { LedgerContext, LedgerDeps, ReviewStatePatch, TransactionOptions } from './ports'
import { rebuildAccountBalance } from './rebuild-balance'
import {
  applyRefundLinks,
  getRefundLinks,
  linkRefund,
  listRefundTargets,
  suggestRefundLinks,
  unlinkRefund,
  type ApplyRefundsInput,
  type SuggestRefundsInput,
  setRefundParts,
  summarizeRefunds,
} from './refund-links'
import type { RefundPart } from '@/server/modules/reports/domain/refund'
import type { LedgerTxn } from '../domain/types'
import type { RefundAllocationFilter } from './ports'
import { setTransactionLinks, type SetTransactionLinksOptions } from './set-links'
import { setReviewState } from './set-review-state'
import { runInTransaction, type LedgerUnitOfWork } from './unit-of-work'
import type { UpsertPlannedInput } from './upsert-planned'
import {
  updateTransaction,
  type UpdateTransactionInput,
  type UpdateTransactionOptions,
} from './update-transaction'
import type { TxnLinksInput } from '../domain/links'
import type { TxnStatus } from '../domain/types'

/**
 * Fachada com as dependências já ligadas: é o que UI, rotas, bot e MCP consomem (ADR-025).
 * Cada método recebe `{ userId }` como primeiro argumento.
 */
export function createLedgerService(deps: LedgerDeps) {
  return {
    createTransaction: (ctx: LedgerContext, input: CreateTransactionInput) =>
      createTransaction(deps, ctx, input),
    updateTransaction: (
      ctx: LedgerContext,
      id: string,
      input: UpdateTransactionInput,
      opts?: UpdateTransactionOptions,
    ) => updateTransaction(deps, ctx, id, input, opts),
    deleteTransaction: (ctx: LedgerContext, id: string) => deleteTransaction(deps, ctx, id),
    changeTransactionStatus: (ctx: LedgerContext, id: string, to: TxnStatus) =>
      changeTransactionStatus(deps, ctx, id, to),
    createTransfer: (ctx: LedgerContext, input: CreateTransferInput) =>
      createTransfer(deps, ctx, input),
    rebuildAccountBalance: (ctx: LedgerContext, accountId: string) =>
      rebuildAccountBalance(deps, ctx, accountId),
    getAccountPosition: (ctx: LedgerContext, accountId: string) =>
      getAccountPosition(deps, ctx, accountId),
    listAccountPositions: (ctx: LedgerContext, opts?: { includeArchived?: boolean }) =>
      listAccountPositions(deps, ctx, opts),
    getTransaction: (ctx: LedgerContext, id: string) => getTransaction(deps, ctx, id),
    /** Data até a qual cada conta está conferida (trava por período). */
    getReconciledUntilByAccount: (ctx: LedgerContext, accountIds: readonly string[]) =>
      deps.repo.findReconciledUntilByAccount(ctx.userId, accountIds),
    listTransactions: (ctx: LedgerContext, input?: ListTransactionsInput) =>
      listTransactions(deps, ctx, input),
    setTransactionLinks: (
      ctx: LedgerContext,
      id: string,
      links: TxnLinksInput,
      opts?: SetTransactionLinksOptions,
    ) => setTransactionLinks(deps, ctx, id, links, opts),
    setReviewState: (ctx: LedgerContext, id: string, patch: ReviewStatePatch) =>
      setReviewState(deps, ctx, id, patch),
    getRefundLinks: (ctx: LedgerContext, id: string) => getRefundLinks(deps, ctx, id),
    /** Liga um estorno ou reembolso ao gasto; só o vínculo muda. */
    linkRefund: (ctx: LedgerContext, refundId: string, expenseId: string, amountCents?: number) =>
      linkRefund(deps, ctx, refundId, expenseId, amountCents),
    /** Substitui as partes de um reembolso dividido. */
    setRefundParts: (ctx: LedgerContext, refundId: string, parts: readonly RefundPart[]) =>
      setRefundParts(deps, ctx, refundId, parts),
    unlinkRefund: (ctx: LedgerContext, refundId: string, expenseId?: string) =>
      unlinkRefund(deps, ctx, refundId, expenseId),
    summarizeRefunds: (ctx: LedgerContext, txns: readonly LedgerTxn[]) =>
      summarizeRefunds(deps, ctx, txns),
    listRefundAllocations: (ctx: LedgerContext, filter: RefundAllocationFilter) =>
      deps.repo.listRefundAllocations(ctx.userId, filter),
    listRefundTargets: (
      ctx: LedgerContext,
      refundId: string,
      opts?: { q?: string; limit?: number },
    ) => listRefundTargets(deps, ctx, refundId, opts),
    suggestRefundLinks: (ctx: LedgerContext, input?: SuggestRefundsInput) =>
      suggestRefundLinks(deps, ctx, input),
    applyRefundLinks: (ctx: LedgerContext, input: ApplyRefundsInput) =>
      applyRefundLinks(deps, ctx, input),
    /** Adiamentos da fila de revisão: id -> data. */
    listReviewSnoozes: (ctx: LedgerContext) => deps.repo.listReviewSnoozes(ctx.userId),
    /** Cria a linha zerada de `AccountBalance` (idempotente). */
    openAccountBalance: (ctx: LedgerContext, accountId: string) =>
      openAccountBalance(deps, ctx, accountId),
    /** Previsto idempotente por `occurrenceKey` (transação própria). */
    upsertPlannedByOccurrenceKey: (ctx: LedgerContext, input: UpsertPlannedInput) =>
      runInTransaction(deps, ctx, (uow) => uow.upsertPlannedByOccurrenceKey(input)),
    upsertPlannedBatch: (ctx: LedgerContext, inputs: UpsertPlannedInput[]) =>
      runInTransaction(deps, ctx, (uow) => uow.upsertPlannedBatch(inputs)),
    /**
     * Unit of work: `fn` roda numa única transação com as operações do ledger e o handle
     * opaco (`uow.tx`) para outro módulo escrever na mesma transação. Ver `runInTransaction`.
     */
    runInTransaction: <T>(
      ctx: LedgerContext,
      fn: (uow: LedgerUnitOfWork) => Promise<T>,
      options?: TransactionOptions,
    ) => runInTransaction(deps, ctx, fn, options),
  }
}

export type LedgerService = ReturnType<typeof createLedgerService>
