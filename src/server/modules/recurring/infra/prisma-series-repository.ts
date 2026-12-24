import type { PrismaClient, RecurringSeries } from '@/generated/prisma/client'
import { prismaClientOf, type TransactionHandle } from '@/server/modules/ledger'
import type { SeriesRecord, SeriesRepository } from '../application/ports'

function toRecord(row: RecurringSeries): SeriesRecord {
  return { ...row }
}

/**
 * Repositório Prisma das séries. Escreve apenas em `recurring_series`; lê conta, referências e
 * vínculos de outros módulos. Com `tx`, entra na transação do ledger.
 */
export function createPrismaSeriesRepository(db: PrismaClient): SeriesRepository {
  const clientOf = (tx?: TransactionHandle) => (tx ? prismaClientOf(tx) : db)

  return {
    async findAccount(userId, accountId) {
      return db.account.findFirst({
        where: { id: accountId, userId },
        select: { id: true, type: true, isArchived: true },
      })
    },

    async refsExist(userId, refs) {
      const counts = await Promise.all([
        refs.categoryId ? db.category.count({ where: { id: refs.categoryId, userId } }) : 1,
        refs.merchantId ? db.merchant.count({ where: { id: refs.merchantId, userId } }) : 1,
        refs.loanId ? db.loan.count({ where: { id: refs.loanId, userId } }) : 1,
      ])
      return counts.every((count) => count > 0)
    },

    async listSeries(userId, opts = {}) {
      const rows = await db.recurringSeries.findMany({
        where: { userId, ...(opts.activeOnly ? { isActive: true } : {}) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      return rows.map(toRecord)
    },

    async findSeries(userId, id) {
      const row = await db.recurringSeries.findFirst({ where: { id, userId } })
      return row ? toRecord(row) : null
    },

    async findSeriesByIds(userId, ids, tx) {
      if (ids.length === 0) return []
      const rows = await clientOf(tx).recurringSeries.findMany({
        where: { userId, id: { in: [...ids] } },
      })
      return rows.map(toRecord)
    },

    async lockSeries(userId, id, tx) {
      const client = prismaClientOf(tx)
      await client.$queryRaw`SELECT id FROM recurring_series WHERE id = ${id} AND user_id = ${userId} FOR UPDATE`
      const row = await client.recurringSeries.findFirst({ where: { id, userId } })
      return row ? toRecord(row) : null
    },

    async insertSeries(series, tx) {
      return toRecord(await prismaClientOf(tx).recurringSeries.create({ data: series }))
    },

    async updateSeries(userId, id, patch, tx) {
      return toRecord(
        await prismaClientOf(tx).recurringSeries.update({ where: { id, userId }, data: patch }),
      )
    },

    async listUserIdsWithActiveSeries() {
      const rows = await db.recurringSeries.findMany({
        where: { isActive: true },
        distinct: ['userId'],
        select: { userId: true },
      })
      return rows.map((row) => row.userId)
    },

    async hasDependents(transactionIds, tx) {
      const client = prismaClientOf(tx)
      const ids = [...transactionIds]
      const counts = await Promise.all([
        client.cardInstallment.count({ where: { ledgerTransactionId: { in: ids } } }),
        client.loanInstallment.count({ where: { transactionId: { in: ids } } }),
        client.reconciliation.count({ where: { adjustmentTransactionId: { in: ids } } }),
      ])
      return counts.some((count) => count > 0)
    },
  }
}
