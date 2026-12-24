import { dateKey } from '../domain/reconciliation'
import { findSuspects as findInLedger, FUTURE_WINDOW_DAYS } from '../domain/suspects'
import type { ReconciliationSuspect } from '../domain/suspects'
import { listAllTransactions } from './list-all'
import type { LedgerContext } from './ports'
import { reconcileAccount } from './reconcile-account'
import type { ReconciliationDeps } from './reconciliation-ports'
import { loadAccount } from './shared'

export interface FindSuspectsInput {
  accountId: string
  /** Meio-dia UTC. */
  asOfDate: Date
  /** Centavos, assinado. */
  bankBalance: number
}

export interface SuspectsResult {
  /** `bankBalance` menos o saldo na data sem o ajuste da conferência. */
  difference: number
  suspects: ReconciliationSuspect[]
}

/** Só leitura. O período já coberto por uma conferência anterior não é reexaminado. */
export async function findSuspects(
  deps: ReconciliationDeps,
  ctx: LedgerContext,
  input: FindSuspectsInput,
): Promise<SuspectsResult> {
  const preview = await reconcileAccount(deps, ctx, { ...input, createAdjustment: false })
  const account = await loadAccount(deps.repo, ctx.userId, input.accountId)
  const history = await deps.reconciliations.listByAccount(ctx.userId, input.accountId)
  const previous = history.find(
    (row) => row.status !== 'UNDONE' && dateKey(row.asOfDate) < dateKey(input.asOfDate),
  )
  const to = new Date(input.asOfDate.getTime() + FUTURE_WINDOW_DAYS * 86_400_000)
  const all = await listAllTransactions(deps.repo, ctx.userId, { accountId: input.accountId, to })
  const adjustmentIds = new Set(history.map((row) => row.adjustmentTransactionId))
  const txns = all.filter(
    (txn) =>
      !adjustmentIds.has(txn.id) &&
      (!previous ||
        txn.status === 'PENDING' ||
        txn.status === 'PLANNED' ||
        dateKey(txn.date) > dateKey(previous.asOfDate)),
  )
  return {
    difference: preview.difference,
    suspects: findInLedger({
      accountType: account.type,
      asOfDate: input.asOfDate,
      difference: preview.difference,
      txns: txns.map(({ id, date, amount, description, status }) => ({
        id,
        date,
        amount,
        description,
        status,
      })),
    }),
  }
}
