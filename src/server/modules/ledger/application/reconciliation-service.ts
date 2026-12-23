import { getBalanceAsOf } from './get-balance-as-of'
import { listReconciliations } from './list-reconciliations'
import type { LedgerContext } from './ports'
import { reconcileAccount, type ReconcileAccountInput } from './reconcile-account'
import type { ReconciliationDeps } from './reconciliation-ports'

/** Fachada da conferência de saldo: a mesma função serve UI, bot e MCP (ADR-025). */
export function createReconciliationService(deps: ReconciliationDeps) {
  return {
    getBalanceAsOf: (ctx: LedgerContext, accountId: string, asOfDate: Date) =>
      getBalanceAsOf(deps, ctx, accountId, asOfDate),
    /** Sem `createAdjustment` devolve a prévia e não grava nada. */
    reconcileAccount: (ctx: LedgerContext, input: ReconcileAccountInput) =>
      reconcileAccount(deps, ctx, input),
    listReconciliations: (ctx: LedgerContext, accountId: string) =>
      listReconciliations(deps, ctx, accountId),
  }
}

export type ReconciliationService = ReturnType<typeof createReconciliationService>
