import type { PrismaClient } from '@/generated/prisma/client'
import { PIX_TAG } from '@/server/modules/reports/domain/refund'
import { REFUND_TAG } from '@/server/modules/reports/domain/shared'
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

    async findLatestCycleBefore(userId, startDate) {
      const row = await db.budgetCycle.findFirst({
        where: { userId, startDate: { lt: toDate(startDate) } },
        orderBy: { startDate: 'desc' },
        include: { lines: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      })
      return row ? { cycle: toCycle(row), lines: row.lines.map(toLine) } : null
    },

    async createCycleWithLines(userId, data, lines) {
      const startDate = toDate(data.startDate)
      // `upsert` com `update` vazio: cria com as linhas ou devolve o que outra requisição criou.
      const row = await db.budgetCycle.upsert({
        where: { userId_startDate: { userId, startDate } },
        create: {
          userId,
          startDate,
          endDate: toDate(data.endDate),
          flexAmount: data.flexCents,
          cushion: data.cushionCents,
          expectedIncome: data.expectedIncomeCents,
          lines: { create: lines.map((line) => ({ ...line })) },
        },
        update: {},
        include: { lines: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      })
      return { cycle: toCycle(row), lines: row.lines.map(toLine) }
    },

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
          key: true,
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
      const endOfDay = (iso: string) => new Date(`${iso}T23:59:59.999Z`)
      const rows = await db.transaction.findMany({
        where: {
          userId,
          date: { gte: new Date(`${window.start}T00:00:00.000Z`), lte: endOfDay(window.end) },
          AND: [
            {
              OR: [
                { status: { not: 'PLANNED' } },
                // Parcela de compra que já venceu e o sync de status ainda não promoveu.
                {
                  status: 'PLANNED',
                  date: { lte: endOfDay(window.today) },
                  account: { is: { type: 'CREDIT_CARD' } },
                  cardInstallment: { isNot: null },
                },
              ],
            },
            // Ocorrência de série recorrente (e o estorno dela) já é compromisso fixo: se também
            // contasse no flex, seria descontada duas vezes.
            {
              OR: [
                { kind: 'EXPENSE', seriesId: null },
                // Devoluções ligadas (FC2-EX-22), por `refundOfId` ou por partes; a exclusão da
                // dividida é decidida por parte.
                {
                  kind: 'INCOME',
                  refundOf: { is: { kind: 'EXPENSE', seriesId: null } },
                },
                {
                  kind: 'ADJUSTMENT',
                  seriesId: null,
                  refundOf: { is: { kind: 'EXPENSE', seriesId: null } },
                },
                {
                  kind: { in: ['INCOME', 'ADJUSTMENT'] },
                  seriesId: null,
                  refundAllocations: { some: {} },
                },
                // Sem vínculo, pelas tags: ajuste com `estorno`; entrada com `estorno` e `pix`.
                { kind: 'ADJUSTMENT', tags: { has: REFUND_TAG }, seriesId: null, refundOfId: null },
                {
                  kind: 'INCOME',
                  tags: { hasEvery: [REFUND_TAG, PIX_TAG] },
                  seriesId: null,
                  refundOfId: null,
                },
              ],
            },
          ],
        },
        select: {
          id: true,
          date: true,
          amount: true,
          categoryId: true,
          kind: true,
          status: true,
          excludeFromBudget: true,
          refundOf: {
            select: {
              id: true,
              kind: true,
              excludeFromBudget: true,
              categoryId: true,
              amount: true,
              tags: true,
            },
          },
          refundAllocations: {
            select: {
              expenseId: true,
              amountCents: true,
              expense: {
                select: {
                  kind: true,
                  excludeFromBudget: true,
                  categoryId: true,
                  seriesId: true,
                  tags: true,
                },
              },
            },
          },
          tags: true,
          description: true,
          account: { select: { type: true } },
        },
      })
      // O filtro acima só deixa passar `PLANNED` de parcela vencida: já é gasto.
      return rows.map(({ account, refundAllocations, ...row }) => ({
        ...row,
        ...(refundAllocations?.length ? { allocations: refundAllocations } : {}),
        accountType: account.type,
        status: row.status === 'PLANNED' ? ('PENDING' as const) : row.status,
        date: toIso(row.date),
      }))
    },
  }
}
