import { ACCOUNT_WINDOW_DAYS, accountUsageOf, usageEvents } from '../domain/history'
import { selectRecentMerchants } from '../domain/recent-merchants'
import type { MerchantMemory, RecentMerchant } from '../domain/types'
import type { MerchantHistoryRow, MerchantRecord, MerchantsDeps } from './ports'

export const MEMORY_MERCHANT_LIMIT = 300

export type MerchantMemoryList = { merchants: MerchantMemory[]; recent: RecentMerchant[] }

function shiftDay(day: string, delta: number): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + delta)
  return date.toISOString().slice(0, 10)
}

export async function listMerchantMemory(
  deps: Pick<MerchantsDeps, 'merchants'>,
  userId: string,
  today: string,
): Promise<MerchantMemoryList> {
  const ids = await deps.merchants.listRecentlyUsedIds(userId, {
    until: today,
    limit: MEMORY_MERCHANT_LIMIT,
  })
  if (ids.length === 0) return { merchants: [], recent: [] }

  const [records, history] = await Promise.all([
    deps.merchants.listByIds(userId, ids),
    deps.merchants.listHistory(userId, {
      merchantIds: ids,
      since: shiftDay(today, -ACCOUNT_WINDOW_DAYS),
      until: today,
    }),
  ])
  const byId = new Map(records.map((record) => [record.id, record]))
  const historyById = new Map<string, MerchantHistoryRow[]>()
  for (const row of history) {
    const rows = historyById.get(row.merchantId)
    if (rows) rows.push(row)
    else historyById.set(row.merchantId, [row])
  }
  const ordered = ids.flatMap((id) => byId.get(id) ?? [])
  const historyOf = (record: MerchantRecord) => historyById.get(record.id) ?? []

  return {
    merchants: ordered.map((record) => ({
      id: record.id,
      key: record.normalizedKey,
      name: record.name,
      defaultCategoryId: record.defaultCategoryId,
      recentCategoryIds: record.recentCategoryIds,
      // Mesma regra de `computeMemory`: só lançamento categorizado ensina a conta.
      accountUsage: accountUsageOf(
        usageEvents(historyOf(record), today).filter((event) => event.categoryId !== null),
        today,
      ),
      nature: record.nature,
    })),
    recent: selectRecentMerchants(
      ordered.map((record) => ({
        key: record.normalizedKey,
        name: record.name,
        defaultCategoryId: record.defaultCategoryId,
        history: historyOf(record),
      })),
      today,
    ),
  }
}
