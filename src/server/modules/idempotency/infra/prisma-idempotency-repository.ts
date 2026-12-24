import type { PrismaClient } from '@/generated/prisma/client'

import type { IdempotencyRepository } from '../application/run-once'

export function createPrismaIdempotencyRepository(
  prisma: Pick<PrismaClient, 'idempotencyKey'>,
): IdempotencyRepository {
  return {
    find: (id) =>
      prisma.idempotencyKey.findUnique({
        where: { userId_scope_key: id },
        select: { resultId: true },
      }),
    async reserve(id) {
      try {
        await prisma.idempotencyKey.create({ data: id })
        return true
      } catch (error) {
        if ((error as { code?: unknown }).code === 'P2002') return false
        throw error
      }
    },
    async complete(id, resultId) {
      await prisma.idempotencyKey.update({ where: { userId_scope_key: id }, data: { resultId } })
    },
    async release(id) {
      await prisma.idempotencyKey.deleteMany({ where: { ...id, resultId: null } })
    },
  }
}
