/** Regras comuns sobre o histórico: o que conta como uso, janelas e conta preferida. Puro. */

import type { AccountUsage, MerchantHistoryEntry } from './types'

export const ACCOUNT_WINDOW_DAYS = 90

/** Dias de calendário de `date` até `today` (negativo se `date` é futura). */
export function daysAgo(date: string, today: string): number {
  return Math.round(
    (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000,
  )
}

export function isWithinDays(date: string, today: string, days: number): boolean {
  const age = daysAgo(date, today)
  return age >= 0 && age <= days
}

/**
 * Usos do merchant, do mais recente ao mais antigo: só despesa/entrada, sem estorno e sem data
 * futura; as parcelas de uma compra viram um uso só. Empate de data mantém a ordem recebida.
 */
export function usageEvents<T extends MerchantHistoryEntry>(history: T[], today: string): T[] {
  const purchases = new Set<string>()
  return history
    .filter(
      (entry) =>
        (entry.kind === 'EXPENSE' || entry.kind === 'INCOME') &&
        !entry.isRefund &&
        entry.date <= today,
    )
    .sort((a, b) => (a.date === b.date ? 0 : a.date > b.date ? -1 : 1))
    .filter((entry) => {
      if (!entry.purchaseId) return true
      if (purchases.has(entry.purchaseId)) return false
      purchases.add(entry.purchaseId)
      return true
    })
}

/** Contas usadas nos últimos 90 dias, sem as arquivadas. */
export function accountUsageOf(events: MerchantHistoryEntry[], today: string): AccountUsage[] {
  const usage = new Map<string, AccountUsage>()
  for (const event of events) {
    if (event.accountArchived || !isWithinDays(event.date, today, ACCOUNT_WINDOW_DAYS)) continue
    const current = usage.get(event.accountId)
    if (!current) {
      usage.set(event.accountId, { accountId: event.accountId, count: 1, lastUsedAt: event.date })
    } else {
      current.count += 1
      if (event.date > current.lastUsedAt) current.lastUsedAt = event.date
    }
  }
  return [...usage.values()]
}

/** Mais frequente na janela; empate pela mais recente (RN-06). Nunca por nome. */
export function preferredAccount(usage: AccountUsage[], today: string): AccountUsage | null {
  const candidates = usage.filter((item) =>
    isWithinDays(item.lastUsedAt, today, ACCOUNT_WINDOW_DAYS),
  )
  let best: AccountUsage | null = null
  for (const item of candidates) {
    if (
      !best ||
      item.count > best.count ||
      (item.count === best.count && item.lastUsedAt > best.lastUsedAt)
    ) {
      best = item
    }
  }
  return best
}
