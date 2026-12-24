import type { PrismaClient, Reconciliation } from '@/generated/prisma/client'
import type { TransactionHandle } from '../application/ports'
import type {
  NewReconciliation,
  ReconciliationPatch,
  ReconciliationRecord,
  ReconciliationRepository,
} from '../application/reconciliation-ports'
import { prismaClientOf } from './transaction-handle'

function toRecord(row: Reconciliation): ReconciliationRecord {
  return {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    asOfDate: row.asOfDate,
    bankBalance: row.bankBalance,
    ledgerBalance: row.ledgerBalance,
    difference: row.difference,
    status: row.status,
    adjustmentTransactionId: row.adjustmentTransactionId,
    note: row.note,
    reconciledIds: Array.isArray(row.reconciledIds)
      ? row.reconciledIds.filter((id): id is string => typeof id === 'string')
      : [],
    reconciledCount: row.reconciledCount,
    createdAt: row.createdAt,
  }
}

export class PrismaReconciliationRepository implements ReconciliationRepository {
  constructor(private readonly client: PrismaClient) {}

  private db(tx?: TransactionHandle) {
    return tx ? prismaClientOf(tx) : this.client
  }

  async listByAccount(userId: string, accountId: string, tx?: TransactionHandle) {
    const rows = await this.db(tx).reconciliation.findMany({
      where: { userId, accountId },
      orderBy: [{ asOfDate: 'desc' }, { createdAt: 'desc' }],
    })
    return rows.map(toRecord)
  }

  async insert(row: NewReconciliation, tx?: TransactionHandle) {
    return toRecord(await this.db(tx).reconciliation.create({ data: row }))
  }

  async update(userId: string, id: string, patch: ReconciliationPatch, tx?: TransactionHandle) {
    return toRecord(await this.db(tx).reconciliation.update({ where: { id, userId }, data: patch }))
  }
}
