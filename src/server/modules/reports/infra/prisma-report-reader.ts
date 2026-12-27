import type { PrismaClient } from '@/generated/prisma/client'

import { toReportTxn } from '../domain/report-row'
import type { ReportTxn } from '../domain/types'

const CATEGORY_SELECT = {
  id: true,
  key: true,
  name: true,
  icon: true,
  colorKey: true,
  nature: true,
} as const

const CATEGORY_WITH_PARENT = {
  select: { ...CATEGORY_SELECT, parent: { select: CATEGORY_SELECT } },
} as const

const EXPENSE_SELECT = {
  id: true,
  date: true,
  amount: true,
  description: true,
  excludeFromBudget: true,
  kind: true,
  category: CATEGORY_WITH_PARENT,
  account: { select: { name: true } },
} as const

const REFUND_SELECT = {
  id: true,
  date: true,
  amount: true,
  description: true,
  kind: true,
  status: true,
  tags: true,
  occurrenceKey: true,
  account: { select: { type: true } },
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
          occurrenceKey: true,
          refundOfId: true,
          account: { select: { id: true, name: true, type: true } },
          category: CATEGORY_WITH_PARENT,
          refundOf: { select: EXPENSE_SELECT },
          refundAllocations: {
            select: { expenseId: true, amountCents: true, expense: { select: EXPENSE_SELECT } },
          },
          // Sem recorte de período: o estorno pode cair em outro mês.
          refunds: {
            select: { ...REFUND_SELECT, refundAllocations: { select: { id: true }, take: 1 } },
          },
          expenseAllocations: {
            select: { amountCents: true, refund: { select: REFUND_SELECT } },
          },
        },
      })
      return rows.map(toReportTxn)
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
