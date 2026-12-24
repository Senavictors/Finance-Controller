import type { LedgerContext } from './ports'
import type { ReconciliationDeps, ReconciliationRecord } from './reconciliation-ports'
import { loadAccount } from './shared'

/** Histórico de conferências da conta, mais recente primeiro (conta arquivada também lê). */
export async function listReconciliations(
  deps: ReconciliationDeps,
  ctx: LedgerContext,
  accountId: string,
): Promise<ReconciliationRecord[]> {
  await loadAccount(deps.repo, ctx.userId, accountId)
  return deps.reconciliations.listByAccount(ctx.userId, accountId)
}
