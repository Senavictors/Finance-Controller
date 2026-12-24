import { describe, expect, it, vi } from 'vitest'
import {
  createCycleSettingsReader,
  createHistoryReader,
  createPurchaseReader,
} from './prisma-readers'

function cycleDb(cycleMode: string | null, payDay: number | null) {
  return {
    userSettings: { findUnique: vi.fn(async () => (cycleMode ? { cycleMode } : null)) },
    incomeRule: { findFirst: vi.fn(async () => (payDay ? { payDay } : null)) },
  }
}
const read = (db: ReturnType<typeof cycleDb>) => createCycleSettingsReader(db as never).read('u1')

describe('leitores Prisma da captura', () => {
  it('ciclo de renda usa o payDay da regra ativa mais antiga', async () => {
    const db = cycleDb(null, 5)
    expect(await read(db)).toEqual({ mode: 'INCOME_CYCLE', payDay: 5 })
    expect(db.incomeRule.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1', isActive: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    )
  })

  it('mês calendário quando escolhido ou sem regra ativa', async () => {
    expect(await read(cycleDb('CALENDAR_MONTH', 5))).toEqual({ mode: 'CALENDAR_MONTH' })
    expect(await read(cycleDb('INCOME_CYCLE', null))).toEqual({ mode: 'CALENDAR_MONTH' })
  })

  it('compra pelo lançamento, filtrada pelo dono', async () => {
    const db = {
      cardInstallment: {
        findFirst: vi.fn(async () => ({ purchaseId: 'p1' })),
        findMany: vi.fn(async () => [{ ledgerTransactionId: 't1' }, { ledgerTransactionId: 't2' }]),
      },
    }
    const reader = createPurchaseReader(db as never)
    expect(await reader.findByTransaction('u1', 't1')).toEqual({
      purchaseId: 'p1',
      transactionIds: ['t1', 't2'],
    })
    expect(db.cardInstallment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ledgerTransactionId: 't1', purchase: { userId: 'u1' } },
      }),
    )
    db.cardInstallment.findFirst.mockResolvedValueOnce(null as never)
    expect(await reader.findByTransaction('u1', 'x')).toBeNull()
  })

  it('conta padrão vem do lançamento mais recente, nunca do nome', async () => {
    const db = { transaction: { findFirst: vi.fn(async () => ({ accountId: 'a1' })) } }
    const reader = createHistoryReader(db as never)
    expect(await reader.findLastCaptureAccountId('u1')).toBe('a1')
    expect(db.transaction.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    )
    db.transaction.findFirst.mockResolvedValueOnce(null as never)
    expect(await reader.findLastCaptureAccountId('u1')).toBeNull()
  })
})
