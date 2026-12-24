import type { LedgerTxn } from '../domain/types'
import { listAllTransactions } from './list-all'
import type { LedgerContext, LedgerDeps } from './ports'
import { loadAccount } from './shared'

/** Lançamentos travados por conferência (`RECONCILED`) de uma conta, mais recentes primeiro. */
export async function listLockedTransactions(
  deps: LedgerDeps,
  ctx: LedgerContext,
  accountId: string,
): Promise<LedgerTxn[]> {
  await loadAccount(deps.repo, ctx.userId, accountId)
  const rows = await listAllTransactions(deps.repo, ctx.userId, {
    accountId,
    status: 'RECONCILED',
  })
  return rows.sort((a, b) => b.date.getTime() - a.date.getTime())
}
