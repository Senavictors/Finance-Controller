/** Leituras Prisma da captura. Só lê: quem grava é o ledger e o módulo de cartões. */
import type { PrismaClient } from '@/generated/prisma/client'
import type {
  CaptureHistoryReader,
  CapturePurchaseReader,
  CycleSettingsReader,
} from '../application/ports'

/**
 * Ciclo configurado pelo usuário. Ciclo de renda usa o `payDay` da regra ativa mais antiga;
 * sem regra ativa, mês calendário. Sem linha de configurações vale o padrão do schema.
 */
export function createCycleSettingsReader(
  db: Pick<PrismaClient, 'userSettings' | 'incomeRule'>,
): CycleSettingsReader {
  return {
    async read(userId) {
      const settings = await db.userSettings.findUnique({
        where: { userId },
        select: { cycleMode: true },
      })
      if (settings?.cycleMode === 'CALENDAR_MONTH') return { mode: 'CALENDAR_MONTH' }
      const rule = await db.incomeRule.findFirst({
        where: { userId, isActive: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { payDay: true },
      })
      return rule ? { mode: 'INCOME_CYCLE', payDay: rule.payDay } : { mode: 'CALENDAR_MONTH' }
    },
  }
}

export function createPurchaseReader(
  db: Pick<PrismaClient, 'cardInstallment'>,
): CapturePurchaseReader {
  return {
    async findByTransaction(userId, transactionId) {
      const found = await db.cardInstallment.findFirst({
        where: { ledgerTransactionId: transactionId, purchase: { userId } },
        select: { purchaseId: true },
      })
      if (!found) return null
      const installments = await db.cardInstallment.findMany({
        where: { purchaseId: found.purchaseId, purchase: { userId } },
        orderBy: { installmentNumber: 'asc' },
        select: { ledgerTransactionId: true },
      })
      return {
        purchaseId: found.purchaseId,
        transactionIds: installments.map((item) => item.ledgerTransactionId),
      }
    },
  }
}

export function createHistoryReader(db: Pick<PrismaClient, 'transaction'>): CaptureHistoryReader {
  return {
    async findLastCaptureAccountId(userId) {
      const last = await db.transaction.findFirst({
        where: {
          userId,
          source: { in: ['MANUAL', 'QUICKADD'] },
          kind: { in: ['EXPENSE', 'INCOME'] },
          account: { isArchived: false },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { accountId: true },
      })
      return last?.accountId ?? null
    },
  }
}
