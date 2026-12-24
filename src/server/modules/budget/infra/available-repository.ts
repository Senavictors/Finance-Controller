import type { PrismaClient } from '@/generated/prisma/client'
import { AVAILABLE_ACCOUNT_TYPES } from '../application/get-available'
import type { AvailableReader } from '../application/ports'

const toIso = (date: Date) => date.toISOString().slice(0, 10)
const endOfDay = (iso: string) => new Date(`${iso}T23:59:59.999Z`)

/**
 * Leituras agregadas da engine Disponível, todas por `userId` e sem N+1. Somente leitura: nada
 * é gravado (só o ledger grava lançamentos).
 */
export function createPrismaAvailableReader(db: PrismaClient): AvailableReader {
  return {
    async listCashAccounts(userId) {
      const rows = await db.account.findMany({
        where: { userId, isArchived: false, type: { in: [...AVAILABLE_ACCOUNT_TYPES] } },
        select: {
          id: true,
          overdraftLimit: true,
          balance: { select: { balanceCleared: true, balancePending: true } },
        },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      })
      return rows.map((row) => ({
        id: row.id,
        overdraftLimitCents: row.overdraftLimit,
        balanceClearedCents: row.balance?.balanceCleared ?? 0,
        balancePendingCents: row.balance?.balancePending ?? 0,
      }))
    },

    async findNextIncomeDate(userId, accountIds) {
      const row = await db.transaction.findFirst({
        where: {
          userId,
          accountId: { in: [...accountIds] },
          status: 'PLANNED',
          amount: { gt: 0 },
          OR: [
            { occurrenceKey: { startsWith: 'income:' } },
            { series: { is: { kind: 'INCOME' } } },
            { series: { is: { incomeRuleId: { not: null } } } },
          ],
        },
        orderBy: { date: 'asc' },
        select: { date: true },
      })
      return row ? toIso(row.date) : null
    },

    async listPlanned(userId, { accountIds, until }) {
      const rows = await db.transaction.findMany({
        where: {
          userId,
          accountId: { in: [...accountIds] },
          status: 'PLANNED',
          date: { lte: endOfDay(until) },
        },
        select: {
          id: true,
          accountId: true,
          amount: true,
          date: true,
          description: true,
          occurrenceKey: true,
          transferId: true,
          series: {
            select: { kind: true, loanId: true, incomeRuleId: true, dayTolerance: true },
          },
          loanInstallment: { select: { loanId: true, number: true } },
        },
      })
      const transferIds = rows.flatMap((row) => row.transferId ?? [])
      const legs =
        transferIds.length === 0
          ? []
          : await db.transaction.findMany({
              where: { userId, transferId: { in: transferIds } },
              select: { id: true, transferId: true, accountId: true, statementId: true },
            })

      return rows.map((row) => {
        const other = row.transferId
          ? legs.find((leg) => leg.transferId === row.transferId && leg.id !== row.id)
          : undefined
        return {
          id: row.id,
          accountId: row.accountId,
          amountCents: row.amount,
          date: toIso(row.date),
          description: row.description,
          occurrenceKey: row.occurrenceKey,
          series: row.series,
          loanLink: row.loanInstallment,
          counterpart: other
            ? { accountId: other.accountId, statementId: other.statementId }
            : null,
        }
      })
    },

    async listStatements(userId, { until }) {
      const rows = await db.creditCardStatement.findMany({
        where: { userId, totalAmount: { gt: 0 }, dueDate: { lte: endOfDay(until) } },
        select: {
          id: true,
          accountId: true,
          dueDate: true,
          totalAmount: true,
          paidAmount: true,
          account: { select: { name: true } },
        },
      })
      return rows.map((row) => ({
        id: row.id,
        accountId: row.accountId,
        cardName: row.account.name,
        dueDate: toIso(row.dueDate),
        totalCents: row.totalAmount,
        paidCents: row.paidAmount,
      }))
    },

    async listSettledInstallments(userId, loanIds) {
      const rows = await db.loanInstallment.findMany({
        where: { loanId: { in: [...loanIds] }, loan: { userId }, status: { not: 'PENDING' } },
        select: { loanId: true, number: true, dueDate: true },
      })
      return rows.map((row) => ({ ...row, dueDate: toIso(row.dueDate) }))
    },
  }
}
