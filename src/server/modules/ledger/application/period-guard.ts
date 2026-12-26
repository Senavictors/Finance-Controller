/**
 * Ponto único de aplicação da trava por período (FC2-EX-19): toda escrita do ledger registra
 * aqui o que mudou, e a conferência é feita no fim da transação, sobre o efeito líquido dela
 * (apagar e recriar o mesmo lançamento não muda saldo). Recusar desfaz a transação inteira.
 */
import {
  accountsTouched,
  periodDifference,
  periodLockMessage,
  type PeriodChange,
  type PeriodEntry,
  type PeriodImpact,
} from '../domain/period-lock'
import { dateKey } from '../domain/reconciliation'
import { zeroBuckets } from '../domain/rules'
import { LedgerError } from '../domain/types'
import { periodAllowed, periodMode, reportPeriodBlock, reportPeriodImpacts } from './period-gate'
import type { LedgerDeps, LedgerTx, TransactionOptions } from './ports'

const entryOf = ({ accountId, amount, status, date }: PeriodEntry): PeriodEntry => ({
  accountId,
  amount,
  status,
  date,
})

export function recordPeriodChange(
  changes: PeriodChange[],
  before: PeriodEntry | null,
  after: PeriodEntry | null,
): void {
  const mode = periodMode()
  if (mode === 'silent') return
  changes.push({
    before: before && entryOf(before),
    after: after && entryOf(after),
    routine: mode === 'routine',
  })
}

/** Confere o efeito das mudanças e devolve o que alterou saldo conferido; lança se recusado. */
export async function enforcePeriodLock(
  tx: LedgerTx,
  userId: string,
  changes: readonly PeriodChange[],
): Promise<PeriodImpact[]> {
  const impacts: PeriodImpact[] = []
  const blocked: PeriodImpact[] = []
  for (const accountId of accountsTouched(changes)) {
    let until = await tx.findReconciledUntil(userId, accountId)
    if (!until) continue
    // Sem mudança de saldo atual a linha não foi travada ainda: serializa com `conferir_saldo`.
    await tx.incrementBalance(userId, accountId, zeroBuckets())
    until = await tx.findReconciledUntil(userId, accountId)
    if (!until) continue
    const account = await tx.findAccount(userId, accountId)
    if (!account) continue
    const difference = periodDifference(changes, account, dateKey(until))
    if (difference.total === 0 && difference.blocking === 0) continue
    const impact: PeriodImpact = {
      accountId,
      accountName: account.name ?? null,
      reconciledUntil: dateKey(until),
      differenceCents: difference.total,
    }
    if (difference.blocking !== 0) blocked.push(impact)
    if (difference.total !== 0) impacts.push(impact)
  }
  if (blocked.length > 0 && !periodAllowed()) {
    const error = new LedgerError('LEDGER_RECONCILED_PERIOD', periodLockMessage(blocked), {
      reconciledUntil: blocked[0]!.reconciledUntil,
      accounts: blocked,
    })
    reportPeriodBlock(error)
    throw error
  }
  return impacts
}

/**
 * Transação de um use-case do ledger com a trava aplicada. Dentro de uma unit of work
 * (`deps.periodChanges`) só acumula: quem confere é o fim da transação de fora.
 */
export async function guardedTransaction<T>(
  deps: LedgerDeps,
  userId: string,
  fn: (tx: LedgerTx, changes: PeriodChange[]) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  const outer = deps.periodChanges
  if (outer) return deps.repo.withTransaction((tx) => fn(tx, outer), options)

  let impacts: PeriodImpact[] = []
  const result = await deps.repo.withTransaction(async (tx) => {
    const changes: PeriodChange[] = []
    const value = await fn(tx, changes)
    impacts = await enforcePeriodLock(tx, userId, changes)
    return value
  }, options)
  reportPeriodImpacts(impacts)
  return result
}
