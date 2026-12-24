import { describe, expect, it } from 'vitest'

import { computeMemory } from './compute-memory'
import { daysAgo, preferredAccount } from './history'
import type { MerchantHistoryEntry } from './types'

const TODAY = '2027-01-10'

function entry(patch: Partial<MerchantHistoryEntry> = {}): MerchantHistoryEntry {
  return {
    categoryId: 'c1',
    accountId: 'a1',
    date: '2027-01-05',
    kind: 'EXPENSE',
    isRefund: false,
    ...patch,
  }
}

describe('computeMemory', () => {
  it('promove quando as 3 últimas categorias coincidem', () => {
    const memory = computeMemory(
      [
        entry(),
        entry({ date: '2027-01-04' }),
        entry({ date: '2027-01-03' }),
        entry({ categoryId: 'c2', date: '2027-01-01' }),
      ],
      TODAY,
    )
    expect(memory.recentCategoryIds).toEqual(['c1', 'c1', 'c1'])
    expect(memory.defaultCategoryId).toBe('c1')
  })

  it('não promove com divergência nem com menos de 3', () => {
    expect(computeMemory([entry(), entry()], TODAY).defaultCategoryId).toBeNull()
    expect(
      computeMemory([entry(), entry({ categoryId: 'c2' }), entry()], TODAY).defaultCategoryId,
    ).toBeNull()
  })

  it('ordena por data antes de cortar, mesmo com entrada fora de ordem', () => {
    const memory = computeMemory(
      [entry({ categoryId: 'velha', date: '2026-11-01' }), entry({ categoryId: 'nova' })],
      TODAY,
    )
    expect(memory.recentCategoryIds).toEqual(['nova', 'velha'])
  })

  it('transferência, estorno, sem categoria e data futura não ensinam', () => {
    const memory = computeMemory(
      [
        entry({ kind: 'TRANSFER' }),
        entry({ kind: 'CARD_PAYMENT' }),
        entry({ isRefund: true }),
        entry({ categoryId: null }),
        entry({ date: '2027-01-11' }),
      ],
      TODAY,
    )
    expect(memory).toEqual({ recentCategoryIds: [], defaultCategoryId: null, accountUsage: [] })
  })

  it('parcelas da mesma compra contam uma vez', () => {
    const installments = [1, 2, 3].map(() => entry({ purchaseId: 'p1' }))
    const memory = computeMemory(installments, TODAY)
    expect(memory.recentCategoryIds).toEqual(['c1'])
    expect(memory.defaultCategoryId).toBeNull()
    expect(memory.accountUsage).toEqual([{ accountId: 'a1', count: 1, lastUsedAt: '2027-01-05' }])
  })

  it('uso de conta: janela de 90 dias atravessando o ano, sem arquivadas', () => {
    const memory = computeMemory(
      [
        entry({ date: '2027-01-02' }),
        entry({ date: '2027-01-08' }),
        entry({ accountId: 'limite', date: '2026-10-12' }),
        entry({ accountId: 'fora', date: '2026-10-11' }),
        entry({ accountId: 'arquivada', accountArchived: true }),
      ],
      TODAY,
    )
    expect(daysAgo('2026-10-12', TODAY)).toBe(90)
    expect(memory.accountUsage).toEqual([
      { accountId: 'a1', count: 2, lastUsedAt: '2027-01-08' },
      { accountId: 'limite', count: 1, lastUsedAt: '2026-10-12' },
    ])
  })
})

describe('preferredAccount (CA-05)', () => {
  const usage = (accountId: string, count: number, lastUsedAt: string) => ({
    accountId,
    count,
    lastUsedAt,
  })

  it('frequência vence, empate pela mais recente, janela e vazio', () => {
    expect(
      preferredAccount([usage('b', 3, '2027-01-09'), usage('a', 5, '2027-01-01')], TODAY)
        ?.accountId,
    ).toBe('a')
    expect(
      preferredAccount([usage('a', 3, '2027-01-01'), usage('z', 3, '2027-01-09')], TODAY)
        ?.accountId,
    ).toBe('z')
    expect(
      preferredAccount([usage('z', 3, '2027-01-09'), usage('a', 3, '2027-01-01')], TODAY)
        ?.accountId,
    ).toBe('z')
    expect(preferredAccount([usage('a', 9, '2026-09-01')], TODAY)).toBeNull()
    expect(preferredAccount([], TODAY)).toBeNull()
  })
})
