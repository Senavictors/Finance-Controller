import type { Prisma, PrismaClient } from '@/generated/prisma/client'

import type { RuleRepository } from '../application/ports'

const json = (value: unknown) => value as Prisma.InputJsonValue

export function createPrismaRuleRepository(prisma: PrismaClient): RuleRepository {
  return {
    list: (userId) =>
      prisma.rule.findMany({
        where: { userId },
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      }),
    create: (userId, { conditions, actions, ...data }) =>
      prisma.rule.create({
        data: { ...data, userId, conditions: json(conditions), actions: json(actions) },
      }),
    async update(userId, id, { conditions, actions, ...data }) {
      const { count } = await prisma.rule.updateMany({
        where: { id, userId },
        data: {
          ...data,
          ...(conditions !== undefined ? { conditions: json(conditions) } : {}),
          ...(actions !== undefined ? { actions: json(actions) } : {}),
        },
      })
      return count === 0 ? null : prisma.rule.findFirst({ where: { id, userId } })
    },
    async delete(userId, id) {
      const { count } = await prisma.rule.deleteMany({ where: { id, userId } })
      return count > 0
    },
    async recordHits(userId, hits, at) {
      for (const [id, count] of hits) {
        await prisma.rule.updateMany({
          where: { id, userId },
          data: { hits: { increment: count }, lastHitAt: at },
        })
      }
    },
  }
}
