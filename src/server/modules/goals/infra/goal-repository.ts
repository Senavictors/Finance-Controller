import type { Goal, PrismaClient } from '@/generated/prisma/client'
import { prismaClientOf, type TransactionHandle } from '@/server/modules/ledger'
import type { GoalRepository } from '../application/ports'
import type { GoalRecord } from '../domain/types'

export function toGoalRecord(row: Goal): GoalRecord {
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    name: row.name,
    targetCents: row.targetCents,
    currentCents: row.currentCents,
    targetDate: row.targetDate,
    priority: row.priority,
    accountId: row.accountId,
    loanId: row.loanId,
    categoryId: row.categoryId,
    status: row.status,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** Repositório Prisma de metas. Só escreve em `goals`. */
export function createPrismaGoalRepository(db: PrismaClient): GoalRepository {
  const clientOf = (tx?: TransactionHandle) => (tx ? prismaClientOf(tx) : db)

  return {
    async insert(goal, tx) {
      return toGoalRecord(await clientOf(tx).goal.create({ data: goal }))
    },
    async find(userId, id, tx) {
      const row = await clientOf(tx).goal.findFirst({ where: { id, userId } })
      return row ? toGoalRecord(row) : null
    },
    async list(userId, tx) {
      const rows = await clientOf(tx).goal.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      return rows.map(toGoalRecord)
    },
    async update(userId, id, patch, tx) {
      const client = clientOf(tx)
      const { count } = await client.goal.updateMany({ where: { id, userId }, data: patch })
      if (count === 0) return null
      const row = await client.goal.findFirst({ where: { id, userId } })
      return row ? toGoalRecord(row) : null
    },
    async lock(userId, id, tx) {
      await prismaClientOf(tx)
        .$queryRaw`SELECT id FROM goals WHERE id = ${id} AND user_id = ${userId} FOR UPDATE`
    },
    async lockPriorities(userId, tx) {
      const key = `goals:priority:${userId}`
      await prismaClientOf(tx)
        .$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
    },
  }
}
