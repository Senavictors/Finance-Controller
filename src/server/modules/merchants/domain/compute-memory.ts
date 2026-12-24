/** Memória de um merchant recalculada do histórico (RN-03). Puro e idempotente. */

import { accountUsageOf, usageEvents } from './history'
import type { ComputedMemory, MerchantHistoryEntry } from './types'

export const RECENT_CATEGORY_LIMIT = 3

export function computeMemory(history: MerchantHistoryEntry[], today: string): ComputedMemory {
  const events = usageEvents(history, today).filter((event) => event.categoryId !== null)
  const recentCategoryIds = events
    .slice(0, RECENT_CATEGORY_LIMIT)
    .map((event) => event.categoryId as string)
  const promoted =
    recentCategoryIds.length === RECENT_CATEGORY_LIMIT && new Set(recentCategoryIds).size === 1
  return {
    recentCategoryIds,
    defaultCategoryId: promoted ? recentCategoryIds[0]! : null,
    accountUsage: accountUsageOf(events, today),
  }
}
