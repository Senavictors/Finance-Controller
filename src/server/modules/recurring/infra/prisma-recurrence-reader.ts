/** Leituras das análises de recorrência, todas por `userId`. Nada é gravado. */
import type { PrismaClient } from '@/generated/prisma/client'

import type { RecurrenceReader } from '../application/insight-ports'

const toIso = (date: Date) => date.toISOString().slice(0, 10)

export function createPrismaRecurrenceReader(db: PrismaClient): RecurrenceReader {
  return {
    async listTransactions(userId, { from }) {
      const rows = await db.transaction.findMany({
        where: { userId, date: { gte: new Date(`${from}T00:00:00.000Z`) } },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          accountId: true,
          kind: true,
          status: true,
          source: true,
          amount: true,
          date: true,
          description: true,
          rawDescription: true,
          categoryId: true,
          merchantId: true,
          seriesId: true,
          occurrenceKey: true,
          importHash: true,
          userLocked: true,
          statementId: true,
          transferId: true,
          tags: true,
          refunds: { select: { amount: true, refundAllocations: { select: { id: true } } } },
          expenseAllocations: { select: { amountCents: true } },
          cardInstallment: {
            select: {
              installmentNumber: true,
              purchase: { select: { id: true, installmentCount: true, description: true } },
            },
          },
          loanInstallment: { select: { id: true } },
          goalContributions: { select: { id: true }, take: 1 },
        },
      })
      const legs = new Map<string, Array<{ id: string; accountId: string }>>()
      for (const row of rows) {
        if (!row.transferId) continue
        legs.set(row.transferId, [...(legs.get(row.transferId) ?? []), row])
      }
      return rows.map((row) => ({
        id: row.id,
        accountId: row.accountId,
        kind: row.kind,
        status: row.status,
        source: row.source,
        amountCents: row.amount,
        date: toIso(row.date),
        description: row.description,
        rawDescription: row.rawDescription,
        categoryId: row.categoryId,
        merchantId: row.merchantId,
        seriesId: row.seriesId,
        occurrenceKey: row.occurrenceKey,
        importHash: row.importHash,
        userLocked: (row.userLocked ?? {}) as Record<string, boolean>,
        statementId: row.statementId,
        counterpartAccountId:
          legs.get(row.transferId ?? '')?.find((leg) => leg.id !== row.id)?.accountId ?? null,
        tags: row.tags,
        // Mesma leitura de `refundParts`: as alocações valem; sem elas, o vínculo direto.
        refundedCents:
          row.expenseAllocations.reduce((sum, part) => sum + part.amountCents, 0) +
          row.refunds
            .filter((refund) => refund.refundAllocations.length === 0)
            .reduce((sum, refund) => sum + Math.max(0, refund.amount), 0),
        installment: row.cardInstallment
          ? {
              purchaseId: row.cardInstallment.purchase.id,
              number: row.cardInstallment.installmentNumber,
              count: row.cardInstallment.purchase.installmentCount,
              description: row.cardInstallment.purchase.description,
            }
          : null,
        loanInstallment: row.loanInstallment !== null,
        goalContribution: row.goalContributions.length > 0,
      }))
    },

    async listAccounts(userId) {
      return db.account.findMany({
        where: { userId },
        select: { id: true, name: true, type: true },
      })
    },

    async listCategories(userId) {
      return db.category.findMany({ where: { userId }, select: { id: true, name: true } })
    },

    async listMerchants(userId) {
      return db.merchant.findMany({ where: { userId }, select: { id: true, name: true } })
    },

    async listStatements(userId) {
      const rows = await db.creditCardStatement.findMany({
        where: { userId },
        select: { id: true, dueDate: true, totalAmount: true, paidAmount: true },
      })
      return rows.map((row) => ({
        id: row.id,
        dueDate: toIso(row.dueDate),
        totalCents: row.totalAmount,
        paidCents: row.paidAmount,
      }))
    },

    async listLoanInstallments(userId) {
      const rows = await db.loanInstallment.findMany({
        where: {
          loan: { userId },
          OR: [{ status: 'PAID' }, { loan: { status: { in: ['ACTIVE', 'DEFAULTED'] } } }],
        },
        orderBy: [{ dueDate: 'asc' }, { loanId: 'asc' }, { number: 'asc' }],
        select: {
          loanId: true,
          number: true,
          dueDate: true,
          amountCents: true,
          status: true,
          paidAmountCents: true,
          loan: { select: { name: true, accountId: true, installmentCount: true } },
        },
      })
      return rows.map((row) => ({
        loanId: row.loanId,
        loanName: row.loan.name,
        accountId: row.loan.accountId,
        number: row.number,
        count: row.loan.installmentCount,
        dueDate: toIso(row.dueDate),
        amountCents: row.amountCents,
        status: row.status,
        paidAmountCents: row.paidAmountCents,
      }))
    },

    async listGoalAccountIds(userId) {
      const rows = await db.goal.findMany({
        where: { userId, status: { not: 'ARCHIVED' }, accountId: { not: null } },
        select: { accountId: true },
      })
      return rows.flatMap((row) => row.accountId ?? [])
    },
  }
}
