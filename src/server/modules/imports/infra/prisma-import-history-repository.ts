import type { PrismaClient } from '@/generated/prisma/client'

import type {
  FindPreviousImport,
  ImportBatchRepository,
  ImportHistoryRepository,
  ImportMappingRepository,
  MergeLogEntry,
  SavedCsvMapping,
} from '../application/ports'
import { FileImportError } from '../domain/file/types'

/** Histórico e desfazer. Lê `transactions`; quem apaga lançamentos é o ledger. */
export function createPrismaImportHistoryRepository(
  db: PrismaClient,
  batches: Pick<ImportBatchRepository, 'listRecent'>,
): ImportHistoryRepository {
  return {
    listRecent: batches.listRecent,

    async findBatch(userId, id) {
      const row = await db.importBatch.findFirst({ where: { id, userId } })
      if (!row) return null
      return {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        mergeLog: Array.isArray(row.mergeLog) ? (row.mergeLog as unknown as MergeLogEntry[]) : [],
      }
    },

    async listTransactions(userId, batchId) {
      const rows = await db.transaction.findMany({
        where: { userId, importBatchId: batchId },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        include: {
          cardInstallment: { select: { id: true } },
          loanInstallment: { select: { id: true } },
          refunds: { select: { id: true } },
          expenseAllocations: { select: { refundId: true } },
          _count: { select: { goalContributions: true } },
        },
      })
      return rows.map((row) => ({
        id: row.id,
        date: row.date,
        amount: row.amount,
        description: row.description,
        status: row.status,
        source: row.source,
        createdAt: row.createdAt,
        userLocked: (row.userLocked ?? {}) as Record<string, boolean>,
        transferId: row.transferId,
        seriesId: row.seriesId,
        occurrenceKey: row.occurrenceKey,
        hasDependents:
          row.cardInstallment !== null ||
          row.loanInstallment !== null ||
          row._count.goalContributions > 0,
        // Estornos por vínculo e reembolsos com parte neste gasto.
        refundIds: [
          ...row.refunds.map((refund) => refund.id),
          ...row.expenseAllocations.map((part) => part.refundId),
        ],
      }))
    },

    async markUndone(userId, id) {
      await db.importBatch.updateMany({ where: { id, userId }, data: { status: 'UNDONE' } })
    },
  }
}

export function createPrismaImportMappingRepository(db: PrismaClient): ImportMappingRepository {
  const include = { account: { select: { name: true } } } as const
  const toSaved = (row: {
    accountId: string
    mapping: unknown
    updatedAt: Date
    account: { name: string }
  }): SavedCsvMapping => ({
    accountId: row.accountId,
    accountName: row.account.name,
    mapping: row.mapping,
    updatedAt: row.updatedAt.toISOString(),
  })

  return {
    async find(userId, accountId) {
      const row = await db.importMapping.findFirst({ where: { userId, accountId }, include })
      return row ? toSaved(row) : null
    },

    async list(userId) {
      const rows = await db.importMapping.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        include,
      })
      return rows.map(toSaved)
    },

    async save(userId, accountId, mapping) {
      const owned = await db.account.count({ where: { id: accountId, userId } })
      if (owned === 0) throw new FileImportError('ACCOUNT_NOT_FOUND', 'Conta não encontrada.')
      await db.importMapping.upsert({
        where: { userId_accountId: { userId, accountId } },
        create: { userId, accountId, mapping },
        update: { mapping },
      })
    },

    async remove(userId, accountId) {
      const { count } = await db.importMapping.deleteMany({ where: { userId, accountId } })
      return count > 0
    },
  }
}

export function createPrismaPreviousImport(db: PrismaClient): FindPreviousImport {
  return async (userId, input) => {
    const same = await db.importBatch.findFirst({
      where: { userId, fileSha256: input.fingerprint, status: 'PROCESSED' },
    })
    if (same) return { createdAt: same.createdAt, sameContent: true }
    const period = await db.importBatch.findFirst({
      where: {
        userId,
        accountId: input.accountId,
        periodStart: input.from,
        periodEnd: input.to,
        status: 'PROCESSED',
      },
      orderBy: { createdAt: 'desc' },
    })
    return period ? { createdAt: period.createdAt, sameContent: false } : null
  }
}
