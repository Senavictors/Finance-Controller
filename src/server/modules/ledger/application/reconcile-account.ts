/**
 * Conferência de saldo (FC2-F1-04, ADR-019). Sem `createAdjustment` é só uma prévia. Com ele,
 * o ajuste da diferença e a linha de `reconciliations` são gravados numa única transação do
 * ledger, de forma idempotente por conta e data.
 *
 * Gravar também TRAVA (`RECONCILED`) os efetivados até a data.
 *
 * Ordem de locks (a global do ledger, `docs/domain/ledger.md`): advisory lock da chave de
 * idempotência -> linhas de lançamentos -> linha de `account_balances` da conta. A linha
 * de saldo serializa conferências de datas diferentes e qualquer lançamento que mude o saldo.
 */
import {
  RECONCILIATION_ADJUSTMENT_DESCRIPTION,
  assertBankBalance,
  assertNotBeforeLast,
  assertNotFuture,
  comparableBalance,
  computeDifference,
  countsInComparison,
  dateKey,
  excludedFromComparison,
  reconciliationKey,
} from '../domain/reconciliation'
import { zeroBuckets } from '../domain/rules'
import { LedgerError, type LedgerTxn } from '../domain/types'
import { listAllTransactions } from './list-all'
import type { LedgerContext, LedgerReader, LedgerTx } from './ports'
import type {
  ReconciliationDeps,
  ReconciliationRecord,
  ReconciliationStatus,
} from './reconciliation-ports'
import { loadAccount } from './shared'
import { runInTransactionWithTx, type LedgerUnitOfWork } from './unit-of-work'
import type { UpdateTransactionInput } from './update-transaction'

export interface ReconcileAccountInput {
  accountId: string
  /** Meio-dia UTC, hoje ou passado. */
  asOfDate: Date
  /** Centavos, assinado (dívida de cartão é negativa). */
  bankBalance: number
  createAdjustment?: boolean
  /** Vai para `notes` do ajuste e para a conferência. */
  note?: string
}

export interface ReconciliationPreview {
  status: 'MATCHED' | 'MISMATCH'
  /** Saldo comparável (`comparableBalance`) na data SEM o ajuste de conciliação desta conta e data. */
  before: number
  /** Saldo comparável na data como está hoje (com o ajuste, se houver). */
  current: number
  bankBalance: number
  /** `bankBalance - before`: valor que o ajuste passa a ter. */
  difference: number
  existingAdjustment: { transactionId: string; amount: number } | null
  pendingUntilDate: number
}

export interface ReconciliationResult {
  status: Exclude<ReconciliationStatus, 'UNDONE'>
  before: number
  /** Saldo comparável na data depois da conferência (igual a `bankBalance`). */
  after: number
  bankBalance: number
  difference: number
  adjustmentTransactionId: string | null
  reconciliationId: string
  /** Lançamentos travados por esta conferência. */
  reconciledCount: number
  /** `true` quando nada foi gravado (repetição idêntica). */
  unchanged: boolean
}

interface Assessment {
  preview: ReconciliationPreview
  adjustment: LedgerTxn | null
  /** Conferência ativa desta conta e data. */
  row: ReconciliationRecord | null
}

/** A primeira conferência pode travar anos de histórico. */
const LOCK_TIMEOUT_MS = 60_000

const SETTLED: readonly string[] = ['CLEARED', 'RECONCILED']

async function assess(
  deps: ReconciliationDeps,
  reader: LedgerReader,
  ctx: LedgerContext,
  input: ReconcileAccountInput,
  adjustment: LedgerTxn | null,
  tx?: LedgerUnitOfWork['tx'],
): Promise<Assessment> {
  const account = await loadAccount(reader, ctx.userId, input.accountId)
  if (account.isArchived) {
    throw new LedgerError('LEDGER_ACCOUNT_ARCHIVED', 'Conta arquivada não pode ser conferida.', {
      accountId: account.id,
    })
  }
  // Movido pelo usuário: regravar ou apagar desfaria a escolha dele sem aviso.
  if (
    adjustment !== null &&
    (adjustment.accountId !== input.accountId ||
      dateKey(adjustment.date) !== dateKey(input.asOfDate))
  ) {
    throw new LedgerError(
      'RECON_ADJUSTMENT_MOVED',
      'O ajuste desta conferência foi movido. Devolva-o para a conta e a data originais ou apague-o antes de conferir de novo.',
      { transactionId: adjustment.id },
    )
  }
  const history = await deps.reconciliations.listByAccount(ctx.userId, input.accountId, tx)
  const active = history.filter((r) => r.status !== 'UNDONE')
  assertNotBeforeLast(input.asOfDate, active[0]?.asOfDate ?? null)

  const sums = await reader.sumByBucketUntil(ctx.userId, input.accountId, input.asOfDate)
  const current = comparableBalance(account.type, sums)
  // Só desconta o ajuste se ele estiver mesmo somado (o usuário pode ter mudado o status).
  const counted = adjustment !== null && countsInComparison(account.type, adjustment.status)
  const before = current - (counted ? adjustment.amount : 0)
  const difference = computeDifference(input.bankBalance, before)

  return {
    preview: {
      status: difference === 0 ? 'MATCHED' : 'MISMATCH',
      before,
      current,
      bankBalance: input.bankBalance,
      difference,
      existingAdjustment: counted
        ? { transactionId: adjustment.id, amount: adjustment.amount }
        : null,
      pendingUntilDate: excludedFromComparison(account.type, sums),
    },
    adjustment,
    row: active.find((r) => dateKey(r.asOfDate) === dateKey(input.asOfDate)) ?? null,
  }
}

/** Campos do ajuste existente que precisam mudar para valer a diferença atual. */
function adjustmentPatch(
  current: LedgerTxn,
  input: ReconcileAccountInput,
  difference: number,
): UpdateTransactionInput {
  const patch: UpdateTransactionInput = {}
  if (current.kind !== 'ADJUSTMENT') patch.kind = 'ADJUSTMENT'
  if (current.amount !== difference || patch.kind) patch.amount = difference
  if (current.date.getTime() !== input.asOfDate.getTime()) patch.date = input.asOfDate
  if (!SETTLED.includes(current.status)) patch.status = 'CLEARED'
  if (!current.excludeFromBudget) patch.excludeFromBudget = true
  if (input.note !== undefined && (input.note || null) !== current.notes) {
    patch.notes = input.note || null
  }
  return patch
}

async function apply(
  deps: ReconciliationDeps,
  ctx: LedgerContext,
  input: ReconcileAccountInput,
  uow: LedgerUnitOfWork,
  tx: LedgerTx,
  { preview, adjustment, row }: Assessment,
): Promise<ReconciliationResult> {
  const { difference, before } = preview
  let adjustmentId: string | null = null
  let wroteLedger = false

  if (difference !== 0) {
    if (!adjustment) {
      const created = await uow.createTransaction({
        accountId: input.accountId,
        kind: 'ADJUSTMENT',
        amount: difference,
        date: input.asOfDate,
        status: 'CLEARED',
        source: 'MANUAL',
        review: 'NEEDS_REVIEW',
        description: RECONCILIATION_ADJUSTMENT_DESCRIPTION,
        notes: input.note || null,
        excludeFromBudget: true,
        occurrenceKey: reconciliationKey(input.accountId, input.asOfDate),
      })
      adjustmentId = created.transaction.id
      wroteLedger = true
    } else {
      const patch = adjustmentPatch(adjustment, input, difference)
      if (Object.keys(patch).length > 0) {
        // O próprio ajuste está travado desde a gravação anterior: destrava para regravar.
        await tx.switchReconciled(ctx.userId, [adjustment.id], 'RECONCILED')
        await uow.updateTransaction(adjustment.id, patch)
        wroteLedger = true
      }
      adjustmentId = adjustment.id
    }
  } else if (adjustment) {
    await tx.switchReconciled(ctx.userId, [adjustment.id], 'RECONCILED')
    await uow.deleteTransaction(adjustment.id)
    wroteLedger = true
  }

  // Trava os efetivados até a data; o saldo não muda.
  const cleared = await listAllTransactions(tx, ctx.userId, {
    accountId: input.accountId,
    status: 'CLEARED',
    to: input.asOfDate,
  })
  const toLock = cleared.map((txn) => txn.id)
  const locked = await tx.switchReconciled(ctx.userId, toLock, 'CLEARED')
  const ids = new Set([...(row?.reconciledIds ?? []), ...toLock])
  if (difference === 0 && adjustment) ids.delete(adjustment.id)
  const reconciledIds = [...ids]

  const status = difference === 0 ? 'MATCHED' : 'ADJUSTED'
  const values = {
    bankBalance: input.bankBalance,
    ledgerBalance: before,
    difference,
    status,
    adjustmentTransactionId: adjustmentId,
    note: input.note === undefined ? (row?.note ?? null) : input.note || null,
    reconciledCount: reconciledIds.length,
  } as const

  let saved = row
  let wroteRow = false
  if (!saved) {
    saved = await deps.reconciliations.insert(
      {
        userId: ctx.userId,
        accountId: input.accountId,
        asOfDate: input.asOfDate,
        ...values,
        reconciledIds,
      },
      uow.tx,
    )
    wroteRow = true
  } else {
    const current = saved
    const changed = (Object.keys(values) as Array<keyof typeof values>).some(
      (key) => current[key] !== values[key],
    )
    if (changed || locked > 0) {
      saved = await deps.reconciliations.update(
        ctx.userId,
        current.id,
        { ...values, reconciledIds },
        uow.tx,
      )
      wroteRow = true
    }
  }

  return {
    status,
    before,
    after: before + difference,
    bankBalance: input.bankBalance,
    difference,
    adjustmentTransactionId: adjustmentId,
    reconciliationId: saved.id,
    reconciledCount: reconciledIds.length,
    unchanged: !wroteLedger && !wroteRow,
  }
}

export async function reconcileAccount(
  deps: ReconciliationDeps,
  ctx: LedgerContext,
  input: ReconcileAccountInput & { createAdjustment: true },
): Promise<ReconciliationResult>
export async function reconcileAccount(
  deps: ReconciliationDeps,
  ctx: LedgerContext,
  input: ReconcileAccountInput,
): Promise<ReconciliationPreview | ReconciliationResult>
export async function reconcileAccount(
  deps: ReconciliationDeps,
  ctx: LedgerContext,
  input: ReconcileAccountInput,
): Promise<ReconciliationPreview | ReconciliationResult> {
  assertNotFuture(input.asOfDate, deps.clock())
  assertBankBalance(input.bankBalance)
  const key = reconciliationKey(input.accountId, input.asOfDate)

  if (!input.createAdjustment) {
    const adjustment = await deps.repo.findTxnByOccurrenceKey(ctx.userId, key)
    return (await assess(deps, deps.repo, ctx, input, adjustment)).preview
  }

  // A `fn` é refeita inteira em deadlock/serialização: tudo é relido dentro dela.
  return runInTransactionWithTx(
    deps,
    ctx,
    async (uow, tx) => {
      // Confere o dono antes de qualquer lock: o incremento abaixo é por `accountId`.
      await loadAccount(tx, ctx.userId, input.accountId)
      await uow.lockOccurrenceKeys([key])
      const found = await uow.findTransactionByOccurrenceKey(key)
      const adjustment = found ? ((await tx.lockTxns(ctx.userId, [found.id]))[0] ?? null) : null
      // Ordem global de locks: linhas de lançamentos antes da linha de saldo.
      const candidates = await listAllTransactions(tx, ctx.userId, {
        accountId: input.accountId,
        status: 'CLEARED',
        to: input.asOfDate,
      })
      await tx.lockTxns(
        ctx.userId,
        candidates.map((txn) => txn.id),
      )
      await tx.incrementBalance(ctx.userId, input.accountId, zeroBuckets())
      const assessment = await assess(deps, tx, ctx, input, adjustment, uow.tx)
      return apply(deps, ctx, input, uow, tx, assessment)
    },
    { timeoutMs: LOCK_TIMEOUT_MS, periodExempt: true },
  )
}
