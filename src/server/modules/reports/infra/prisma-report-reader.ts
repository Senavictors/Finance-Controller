import type { PrismaClient } from '@/generated/prisma/client'

import type { ReportCategoryRef, ReportTxn } from '../domain/types'

const CATEGORY_SELECT = {
  id: true,
  key: true,
  name: true,
  icon: true,
  colorKey: true,
  nature: true,
} as const

export interface ReportReader {
  /** Lançamentos do usuário entre dois dias (`AAAA-MM-DD`, inclusive), do mais antigo ao mais novo. */
  listTxns(userId: string, from: string, to: string): Promise<ReportTxn[]>
  /** Primeiro e último dia com lançamento, ou null se não há nenhum. */
  dateRange(userId: string): Promise<{ first: string; last: string } | null>
}

/** Leitura para relatórios (somente leitura: quem grava em `transactions` é o ledger). */
export function createPrismaReportReader(db: PrismaClient): ReportReader {
  return {
    async listTxns(userId, from, to) {
      const rows = await db.transaction.findMany({
        where: {
          userId,
          date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
        },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          date: true,
          amount: true,
          kind: true,
          status: true,
          description: true,
          tags: true,
          excludeFromBudget: true,
          account: { select: { id: true, name: true, type: true } },
          category: { select: { ...CATEGORY_SELECT, parent: { select: CATEGORY_SELECT } } },
        },
      })
      return rows.map((row) => {
        const category: ReportCategoryRef | null = row.category
          ? {
              id: row.category.id,
              key: row.category.key,
              name: row.category.name,
              icon: row.category.icon,
              colorKey: row.category.colorKey,
              nature: row.category.nature,
            }
          : null
        return {
          id: row.id,
          date: row.date,
          amount: row.amount,
          kind: row.kind,
          status: row.status,
          description: row.description,
          tags: row.tags,
          excludeFromBudget: row.excludeFromBudget,
          account: row.account,
          category,
          rootCategory: row.category?.parent ?? category,
        }
      })
    },

    async dateRange(userId) {
      const range = await db.transaction.aggregate({
        where: { userId },
        _min: { date: true },
        _max: { date: true },
      })
      if (!range._min.date || !range._max.date) return null
      return {
        first: range._min.date.toISOString().slice(0, 10),
        last: range._max.date.toISOString().slice(0, 10),
      }
    },
  }
}
