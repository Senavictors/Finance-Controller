/** Repositório em memória para testes (mesmo contrato do Prisma). */

import type { MerchantHistoryRow, MerchantRecord, MerchantRepository } from '../application/ports'

export type MemoryTxn = MerchantHistoryRow & {
  id: string
  userId: string
  status?: 'PLANNED' | 'PENDING' | 'CLEARED' | 'RECONCILED'
}

export function createInMemoryMerchantRepository() {
  const merchants: MerchantRecord[] = []
  const txns: MemoryTxn[] = []

  const effective = (userId: string, until: string) =>
    txns
      .filter(
        (txn) =>
          txn.userId === userId &&
          (txn.kind === 'EXPENSE' || txn.kind === 'INCOME') &&
          txn.status !== 'PLANNED' &&
          txn.date <= until,
      )
      .sort((a, b) => b.date.localeCompare(a.date))

  const repository: MerchantRepository = {
    async ensureByKey(userId, data) {
      let found = merchants.find((m) => m.userId === userId && m.normalizedKey === data.key)
      if (!found) {
        found = {
          id: `m${merchants.length + 1}`,
          userId,
          name: data.name,
          normalizedKey: data.key,
          defaultCategoryId: null,
          recentCategoryIds: [],
          defaultAccountId: null,
          nature: null,
        }
        merchants.push(found)
      }
      return { ...found }
    },
    async findById(userId, id) {
      const found = merchants.find((m) => m.userId === userId && m.id === id)
      return found ? { ...found } : null
    },
    async listByIds(userId, ids) {
      return merchants.filter((m) => m.userId === userId && ids.includes(m.id))
    },
    async listRecentlyUsedIds(userId, { until, limit }) {
      return [...new Set(effective(userId, until).map((txn) => txn.merchantId))].slice(0, limit)
    },
    async listHistory(userId, { merchantIds, since, until, limit }) {
      const rows = effective(userId, until).filter(
        (txn) => merchantIds.includes(txn.merchantId) && (!since || txn.date >= since),
      )
      return limit ? rows.slice(0, limit) : rows
    },
    async saveMemory(userId, merchantId, patch) {
      const found = merchants.find((m) => m.userId === userId && m.id === merchantId)
      if (found) Object.assign(found, patch)
    },
  }

  return { repository, merchants, txns }
}
