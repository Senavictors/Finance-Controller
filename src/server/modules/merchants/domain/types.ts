/** Tipos da memória de merchant (ADR-024, camada 2). Valores em centavos inteiros (ADR-002). */

import type { Draft } from '@/server/modules/capture/domain'

export type MerchantNature = 'MUST' | 'NEED' | 'WANT'

export type AccountUsage = {
  accountId: string
  count: number
  /** 'YYYY-MM-DD'. */
  lastUsedAt: string
}

export type MerchantMemory = {
  id: string
  /** `normalizedKey`. */
  key: string
  name: string
  /** Promovida quando as 3 últimas categorias coincidem. */
  defaultCategoryId: string | null
  /** Até 3, mais recente primeiro. */
  recentCategoryIds: string[]
  /** Últimos 90 dias. */
  accountUsage: AccountUsage[]
  nature: MerchantNature | null
}

export type CategoryRef = { id: string; name: string; type: 'INCOME' | 'EXPENSE' }

export type CategorySuggestion = {
  categoryId: string
  source: 'MERCHANT_DEFAULT' | 'MERCHANT_RECENT'
  /** 0.90 default promovido; 0.55 recente. */
  confidence: number
  /** pt-BR curto, com a contagem real e o nome da categoria. */
  reason: string
}

export type EnrichedDraft = Draft & {
  merchantKey: string | null
  categoryId: string | null
  categorySource: CategorySuggestion['source'] | null
  categoryReason: string | null
  /** No máximo 2, sem repetir a principal. */
  alternatives: CategorySuggestion[]
  accountSuggestion: { id: string; reason: string } | null
}

export type RecentMerchant = {
  key: string
  name: string
  categoryId: string | null
  accountId: string | null
  lastAmountCents: number
  count: number
  lastUsedAt: string
}

/** Um lançamento do ledger visto pela memória. */
export type MerchantHistoryEntry = {
  categoryId: string | null
  accountId: string
  /** 'YYYY-MM-DD'. Em compra parcelada, a data da COMPRA. */
  date: string
  kind: string
  isRefund: boolean
  /** Parcelas da mesma compra contam como um único uso. */
  purchaseId?: string | null
  /** Conta arquivada ensina categoria, mas nunca é sugerida. */
  accountArchived?: boolean
}

export type ComputedMemory = {
  recentCategoryIds: string[]
  defaultCategoryId: string | null
  accountUsage: AccountUsage[]
}
