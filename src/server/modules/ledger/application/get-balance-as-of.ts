import { comparableBalance, excludedFromComparison } from '../domain/reconciliation'
import { assertCalendarDate } from '../domain/rules'
import type { LedgerContext, LedgerDeps } from './ports'
import { loadAccount } from './shared'

export interface BalanceAsOf {
  accountId: string
  asOfDate: Date
  /**
   * O que se compara com o banco, com `date <= asOfDate`: `CLEARED` + `RECONCILED`; no cartão
   * também `PENDING` e `PLANNED`.
   */
  balance: number
  /** `PENDING` + `PLANNED` até a data, fora do saldo; sempre 0 no cartão. */
  pendingUntilDate: number
}

/** Saldo comparável de uma conta numa data (lido do ledger, não do cache). */
export async function getBalanceAsOf(
  deps: LedgerDeps,
  ctx: LedgerContext,
  accountId: string,
  asOfDate: Date,
): Promise<BalanceAsOf> {
  assertCalendarDate(asOfDate, 'asOfDate')
  const account = await loadAccount(deps.repo, ctx.userId, accountId)
  const sums = await deps.repo.sumByBucketUntil(ctx.userId, accountId, asOfDate)
  return {
    accountId,
    asOfDate,
    balance: comparableBalance(account.type, sums),
    pendingUntilDate: excludedFromComparison(account.type, sums),
  }
}
