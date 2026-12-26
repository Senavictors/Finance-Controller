/**
 * Trava por período conferido (FC2-EX-19). Regra pura: a última conferência ativa de uma conta
 * fecha o período até a data dela (inclusive). Uma gravação que mude o saldo comparável da conta
 * nessa data (a mesma definição da conferência, `countsInComparison`) é recusada ou avisada.
 * Exceção pedida pelo dono: `PLANNED` fica sempre de fora, inclusive no cartão.
 */
import { countsInComparison, dateKey } from './reconciliation'
import type { AccountKind, TxnStatus } from './types'

export interface PeriodEntry {
  accountId: string
  /** Centavos, assinado. */
  amount: number
  status: TxnStatus
  date: Date
}

export interface PeriodChange {
  /** `null`: criação. */
  before: PeriodEntry | null
  /** `null`: exclusão. */
  after: PeriodEntry | null
  /** Rotina automática ou desfazer: nunca é recusada, só informada. */
  routine: boolean
}

export interface PeriodImpact {
  accountId: string
  accountName: string | null
  /** `AAAA-MM-DD` da conferência que fecha o período. */
  reconciledUntil: string
  /** Centavos, assinado: quanto o saldo daquela data mudou. */
  differenceCents: number
}

/** Um lançamento nesta situação mexe no saldo conferido de uma conta deste tipo? */
export function countsInPeriodLock(accountType: AccountKind, status: TxnStatus): boolean {
  return status !== 'PLANNED' && countsInComparison(accountType, status)
}

export interface PeriodAccount {
  id: string
  type: AccountKind
}

function contribution(entry: PeriodEntry | null, account: PeriodAccount, until: string): number {
  if (!entry || entry.accountId !== account.id) return 0
  if (!countsInPeriodLock(account.type, entry.status)) return 0
  return dateKey(entry.date) <= until ? entry.amount : 0
}

/** Contas que uma gravação tocou com algo além de previsto, em ordem estável. */
export function accountsTouched(changes: readonly PeriodChange[]): string[] {
  const ids = new Set<string>()
  for (const { before, after } of changes) {
    for (const entry of [before, after]) {
      if (entry && entry.status !== 'PLANNED') ids.add(entry.accountId)
    }
  }
  return [...ids].sort()
}

/**
 * Quanto as mudanças alteram o saldo da conta na data conferida (`until`, `AAAA-MM-DD`).
 * `blocking` ignora as mudanças de rotina; `total` é o que de fato mudou.
 */
export function periodDifference(
  changes: readonly PeriodChange[],
  account: PeriodAccount,
  until: string,
): { blocking: number; total: number } {
  let blocking = 0
  let total = 0
  for (const change of changes) {
    const delta =
      contribution(change.after, account, until) - contribution(change.before, account, until)
    total += delta
    if (!change.routine) blocking += delta
  }
  return { blocking, total }
}

const label = (impact: PeriodImpact) =>
  impact.accountName ? `"${impact.accountName}"` : 'deste lançamento'

/** Mensagem da recusa: diz qual conta e até quando ela foi conferida. */
export function periodLockMessage(blocked: readonly PeriodImpact[]): string {
  const parts = blocked.map(
    (impact) => `A conta ${label(impact)} foi conferida até ${impact.reconciledUntil}.`,
  )
  return `${parts.join(' ')} Este lançamento muda o saldo já conferido.`
}
