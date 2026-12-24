import type { BalanceAsOf } from '../application/get-balance-as-of'
import type { ReconciliationRecord } from '../application/reconciliation-ports'
import { dateKey } from '../domain/reconciliation'

export function toBalanceAsOfDto({ accountId, asOfDate, balance, pendingUntilDate }: BalanceAsOf) {
  return { accountId, date: dateKey(asOfDate), balance, pendingUntilDate }
}

/** Sem `userId`; datas de calendário como `AAAA-MM-DD`. */
export function toReconciliationDto(row: ReconciliationRecord) {
  return {
    id: row.id,
    accountId: row.accountId,
    asOfDate: dateKey(row.asOfDate),
    status: row.status,
    ledgerBalance: row.ledgerBalance,
    bankBalance: row.bankBalance,
    difference: row.difference,
    adjustmentTransactionId: row.adjustmentTransactionId,
    note: row.note,
    reconciledCount: row.reconciledCount,
    createdAt: row.createdAt.toISOString(),
  }
}

export type ReconciliationDto = ReturnType<typeof toReconciliationDto>
