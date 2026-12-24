import type { PrismaClient } from '@/generated/prisma/client'
import { REFUND_TAG } from '@/server/modules/reports'

import type { MerchantRepository } from '../application/ports'

const MERCHANT_SELECT = {
  id: true,
  userId: true,
  name: true,
  normalizedKey: true,
  defaultCategoryId: true,
  recentCategoryIds: true,
  defaultAccountId: true,
  nature: true,
} as const

const USAGE_KINDS: ('EXPENSE' | 'INCOME')[] = ['EXPENSE', 'INCOME']

const startOfDay = (day: string) => new Date(`${day}T00:00:00.000Z`)
const endOfDay = (day: string) => new Date(`${day}T23:59:59.999Z`)

/** Lê `transactions` (quem grava é o ledger) e escreve só em `merchants`. */
export function createPrismaMerchantRepository(db: PrismaClient): MerchantRepository {
  return {
    async ensureByKey(userId, data) {
      // `skipDuplicates` cobre duas capturas simultâneas do mesmo merchant.
      await db.merchant.createMany({
        data: [
          { userId, normalizedKey: data.key, name: data.name, aliases: [], recentCategoryIds: [] },
        ],
        skipDuplicates: true,
      })
      return db.merchant.findUniqueOrThrow({
        where: { userId_normalizedKey: { userId, normalizedKey: data.key } },
        select: MERCHANT_SELECT,
      })
    },

    findById(userId, id) {
      return db.merchant.findFirst({ where: { id, userId }, select: MERCHANT_SELECT })
    },

    listByIds(userId, ids) {
      return db.merchant.findMany({ where: { userId, id: { in: ids } }, select: MERCHANT_SELECT })
    },

    async listRecentlyUsedIds(userId, { until, limit }) {
      const groups = await db.transaction.groupBy({
        by: ['merchantId'],
        where: {
          userId,
          merchantId: { not: null },
          kind: { in: USAGE_KINDS },
          status: { not: 'PLANNED' },
          date: { lte: endOfDay(until) },
        },
        _max: { date: true },
        orderBy: { _max: { date: 'desc' } },
        take: limit,
      })
      return groups.flatMap((group) => group.merchantId ?? [])
    },

    async listHistory(userId, { merchantIds, since, until, limit }) {
      const rows = await db.transaction.findMany({
        where: {
          userId,
          merchantId: { in: merchantIds },
          kind: { in: USAGE_KINDS },
          status: { not: 'PLANNED' },
          date: { ...(since ? { gte: startOfDay(since) } : {}), lte: endOfDay(until) },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        ...(limit ? { take: limit } : {}),
        select: {
          merchantId: true,
          accountId: true,
          categoryId: true,
          date: true,
          kind: true,
          amount: true,
          tags: true,
          refundOfId: true,
          account: { select: { isArchived: true } },
          cardInstallment: {
            select: { purchase: { select: { id: true, purchaseDate: true, totalAmount: true } } },
          },
        },
      })
      return rows.map((row) => {
        const purchase = row.cardInstallment?.purchase ?? null
        return {
          merchantId: row.merchantId as string,
          accountId: row.accountId,
          categoryId: row.categoryId,
          date: (purchase?.purchaseDate ?? row.date).toISOString().slice(0, 10),
          kind: row.kind,
          isRefund: row.refundOfId !== null || row.tags.includes(REFUND_TAG),
          purchaseId: purchase?.id ?? null,
          accountArchived: row.account.isArchived,
          amountCents: Math.abs(purchase?.totalAmount ?? row.amount),
        }
      })
    },

    async saveMemory(userId, merchantId, patch) {
      await db.merchant.updateMany({ where: { id: merchantId, userId }, data: patch })
    },
  }
}
