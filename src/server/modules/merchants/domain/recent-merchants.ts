/** Chips de "recentes" da captura (RN-10): até 8, últimos 60 dias, frequência e depois recência. */

import { isWithinDays, preferredAccount, accountUsageOf, usageEvents } from './history'
import type { MerchantHistoryEntry, RecentMerchant } from './types'

export const RECENT_WINDOW_DAYS = 60
export const RECENT_MERCHANT_LIMIT = 8

export type RecentMerchantSource = {
  key: string
  name: string
  defaultCategoryId: string | null
  /** Do mais recente ao mais antigo; `amountCents` é o total da compra quando parcelada. */
  history: (MerchantHistoryEntry & { amountCents: number })[]
}

export function selectRecentMerchants(
  sources: RecentMerchantSource[],
  today: string,
): RecentMerchant[] {
  const recent: RecentMerchant[] = []
  for (const source of sources) {
    const events = usageEvents(source.history, today).filter((event) =>
      isWithinDays(event.date, today, RECENT_WINDOW_DAYS),
    )
    const latest = events[0]
    if (!latest) continue
    recent.push({
      key: source.key,
      name: source.name,
      categoryId:
        source.defaultCategoryId ??
        events.find((event) => event.categoryId !== null)?.categoryId ??
        null,
      accountId: preferredAccount(accountUsageOf(events, today), today)?.accountId ?? null,
      lastAmountCents: Math.abs(latest.amountCents),
      count: events.length,
      lastUsedAt: latest.date,
    })
  }
  return recent
    .sort(
      (a, b) =>
        b.count - a.count || b.lastUsedAt.localeCompare(a.lastUsedAt) || a.key.localeCompare(b.key),
    )
    .slice(0, RECENT_MERCHANT_LIMIT)
}
