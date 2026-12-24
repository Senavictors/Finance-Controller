import { prisma } from '@/server/db'

import type { RitualRepository } from '../application/get-ritual'

export function getRitualRepository(): RitualRepository {
  return {
    async listLoggedAt(userId, since) {
      const rows = await prisma.transaction.findMany({
        where: {
          userId,
          createdAt: { gte: since },
          source: { in: ['MANUAL', 'QUICKADD', 'BOT'] },
        },
        select: { createdAt: true },
      })
      return rows.map((row) => row.createdAt)
    },
    async getPending(userId) {
      const result = await prisma.transaction.aggregate({
        where: { userId, review: 'NEEDS_REVIEW' },
        _count: true,
        _min: { createdAt: true },
      })
      return { count: result._count, oldestAt: result._min.createdAt }
    },
  }
}
