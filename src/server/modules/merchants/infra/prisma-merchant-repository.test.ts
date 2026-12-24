import { describe, expect, it, vi } from 'vitest'

import type { PrismaClient } from '@/generated/prisma/client'

import { createPrismaMerchantRepository } from './prisma-merchant-repository'

/** Sem banco: confere o escopo por usuário nas consultas e o mapeamento das linhas. */
function fakeDb(rows: unknown[] = []) {
  const db = {
    merchant: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'm1' }),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    transaction: {
      findMany: vi.fn().mockResolvedValue(rows),
      groupBy: vi.fn().mockResolvedValue([{ merchantId: 'm1' }, { merchantId: null }]),
    },
  }
  return { db, repo: createPrismaMerchantRepository(db as unknown as PrismaClient) }
}

const base = {
  merchantId: 'm1',
  accountId: 'a1',
  categoryId: 'c1',
  date: new Date('2026-12-20T12:00:00.000Z'),
  kind: 'EXPENSE',
  amount: -1000,
  tags: [] as string[],
  refundOfId: null,
  account: { isArchived: false },
  cardInstallment: null,
}

describe('prisma merchant repository', () => {
  it('toda consulta e escrita filtra por userId', async () => {
    const { db, repo } = fakeDb()
    await repo.ensureByKey('u1', { key: 'uber', name: 'Uber' })
    await repo.findById('u1', 'm1')
    await repo.listByIds('u1', ['m1'])
    expect(await repo.listRecentlyUsedIds('u1', { until: '2026-12-23', limit: 3 })).toEqual(['m1'])
    await repo.listHistory('u1', { merchantIds: ['m1'], until: '2026-12-23' })
    await repo.saveMemory('u1', 'm1', {
      recentCategoryIds: [],
      defaultCategoryId: null,
      defaultAccountId: null,
    })

    expect(db.merchant.createMany.mock.calls[0]![0].data[0].userId).toBe('u1')
    expect(db.merchant.findUniqueOrThrow.mock.calls[0]![0].where.userId_normalizedKey).toEqual({
      userId: 'u1',
      normalizedKey: 'uber',
    })
    for (const mock of [
      db.merchant.findFirst,
      db.merchant.findMany,
      db.merchant.updateMany,
      db.transaction.findMany,
      db.transaction.groupBy,
    ]) {
      expect(mock.mock.calls[0]![0].where.userId).toBe('u1')
    }
  })

  it('mapeia estorno, parcela (data e total da compra) e valor em módulo', async () => {
    const { db, repo } = fakeDb([
      base,
      { ...base, refundOfId: 't0' },
      { ...base, tags: ['estorno'] },
      {
        ...base,
        cardInstallment: {
          purchase: {
            id: 'p1',
            purchaseDate: new Date('2026-10-02T12:00:00.000Z'),
            totalAmount: 30000,
          },
        },
      },
    ])
    const history = await repo.listHistory('u1', {
      merchantIds: ['m1'],
      since: '2026-09-24',
      until: '2026-12-23',
      limit: 10,
    })
    expect(history.map((row) => row.isRefund)).toEqual([false, true, true, false])
    expect(history[0]).toMatchObject({ date: '2026-12-20', amountCents: 1000, purchaseId: null })
    expect(history[3]).toMatchObject({ date: '2026-10-02', amountCents: 30000, purchaseId: 'p1' })
    expect(db.transaction.findMany.mock.calls[0]![0]).toMatchObject({ take: 10 })
  })
})
