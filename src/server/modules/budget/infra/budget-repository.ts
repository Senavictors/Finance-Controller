import type { PrismaClient } from '@/generated/prisma/client'
import type {
  BudgetCycleRecord,
  BudgetLineRecord,
  BudgetRepository,
  BudgetSettings,
} from '../application/ports'

/** Defaults de `UserSettings` no schema, para usuário sem a linha. */
const DEFAULT_SETTINGS: BudgetSettings = { cycleMode: 'INCOME_CYCLE', cushionCents: 0 }

const toDate = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const toIso = (date: Date) => date.toISOString().slice(0, 10)

function toCycle(row: {
  id: string
  userId: string
  startDate: Date
  endDate: Date
  flexAmount: number
  cushion: number
  expectedIncome: number | null
}): BudgetCycleRecord {
  return {
    id: row.id,
    userId: row.userId,
    startDate: toIso(row.startDate),
    endDate: toIso(row.endDate),
    flexCents: row.flexAmount,
    cushionCents: row.cushion,
    expectedIncomeCents: row.expectedIncome,
  }
}

function toLine(row: BudgetLineRecord): BudgetLineRecord {
  const { id, cycleId, bucket, categoryId, label, plannedCents } = row
  return { id, cycleId, bucket, categoryId, label, plannedCents }
}

/**
 * Persistência do orçamento. `BudgetLine` não tem `userId`: todo acesso filtra pelo ciclo do
 * usuário. Lançamentos são apenas LIDOS (só o ledger grava).
 */
export function createPrismaBudgetRepository(db: PrismaClient): BudgetRepository {
  const findLine = async (userId: string, lineId: string) => {
    const row = await db.budgetLine.findFirst({ where: { id: lineId, cycle: { userId } } })
    return row ? toLine(row) : null
  }

  return {
    async getSettings(userId) {
      const row = await db.userSettings.findUnique({
        where: { userId },
        select: { cycleMode: true, cushionCents: true },
      })
      return row ?? DEFAULT_SETTINGS
    },

    async findCycle(userId, startDate) {
      const row = await db.budgetCycle.findUnique({
        where: { userId_startDate: { userId, startDate: toDate(startDate) } },
        include: { lines: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      })
      return row ? { cycle: toCycle(row), lines: row.lines.map(toLine) } : null
    },

    async upsertCycle(userId, data, defaults) {
      const changes = {
        endDate: toDate(data.endDate),
        flexAmount: data.flexCents,
        cushion: data.cushionCents,
        expectedIncome: data.expectedIncomeCents,
      }
      const startDate = toDate(data.startDate)
      const row = await db.budgetCycle.upsert({
        where: { userId_startDate: { userId, startDate } },
        create: {
          ...changes,
          userId,
          startDate,
          flexAmount: data.flexCents ?? defaults.flexCents,
          cushion: data.cushionCents ?? defaults.cushionCents,
        },
        update: changes,
      })
      return toCycle(row)
    },

    findLine,

    async listLines(userId, cycleId) {
      const rows = await db.budgetLine.findMany({
        where: { cycleId, cycle: { userId } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      return rows.map(toLine)
    },

    async insertLine(userId, cycleId, data) {
      // `findFirstOrThrow` garante que o ciclo é do usuário antes de criar.
      await db.budgetCycle.findFirstOrThrow({
        where: { id: cycleId, userId },
        select: { id: true },
      })
      return toLine(await db.budgetLine.create({ data: { ...data, cycleId } }))
    },

    async updateLine(userId, lineId, data) {
      const { count } = await db.budgetLine.updateMany({
        where: { id: lineId, cycle: { userId } },
        data,
      })
      return count === 0 ? null : findLine(userId, lineId)
    },

    async deleteLine(userId, lineId) {
      const { count } = await db.budgetLine.deleteMany({
        where: { id: lineId, cycle: { userId } },
      })
      return count > 0
    },

    async listExpenseCategories(userId) {
      return db.category.findMany({
        where: { userId, type: 'EXPENSE' },
        select: {
          id: true,
          name: true,
          parentId: true,
          icon: true,
          colorKey: true,
          isArchived: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      })
    },

    async listCycleTransactions(userId, window) {
      const rows = await db.transaction.findMany({
        where: {
          userId,
          status: { not: 'PLANNED' },
          date: {
            gte: new Date(`${window.start}T00:00:00.000Z`),
            lte: new Date(`${window.end}T23:59:59.999Z`),
          },
          OR: [{ kind: 'EXPENSE' }, { kind: 'INCOME', refundOf: { is: { kind: 'EXPENSE' } } }],
        },
        select: {
          id: true,
          date: true,
          amount: true,
          categoryId: true,
          kind: true,
          status: true,
          excludeFromBudget: true,
          refundOf: { select: { kind: true, excludeFromBudget: true } },
        },
      })
      return rows.map((row) => ({ ...row, date: toIso(row.date) }))
    },
  }
}
