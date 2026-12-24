import type { MerchantHistoryEntry, MerchantNature } from '../domain/types'

export type MerchantRecord = {
  id: string
  userId: string
  name: string
  normalizedKey: string
  defaultCategoryId: string | null
  recentCategoryIds: string[]
  defaultAccountId: string | null
  nature: MerchantNature | null
}

export type MerchantHistoryRow = MerchantHistoryEntry & {
  merchantId: string
  /** Módulo do valor; total da compra quando parcelada. */
  amountCents: number
}

export type MerchantMemoryPatch = {
  recentCategoryIds: string[]
  defaultCategoryId: string | null
  defaultAccountId: string | null
}

export type HistoryQuery = {
  merchantIds: string[]
  /** Dias 'YYYY-MM-DD', inclusive. */
  since?: string
  until: string
  limit?: number
}

/**
 * Persistência da memória. Toda operação é escopada por `userId`. O ledger é só LIDO
 * (`listRecentlyUsedIds`, `listHistory`); a escrita alcança apenas `merchants`.
 */
export interface MerchantRepository {
  /** Cria se `(userId, normalizedKey)` não existe; nunca altera um merchant existente. */
  ensureByKey(userId: string, data: { key: string; name: string }): Promise<MerchantRecord>
  findById(userId: string, id: string): Promise<MerchantRecord | null>
  listByIds(userId: string, ids: string[]): Promise<MerchantRecord[]>
  /** Merchants com lançamento efetivado até `until`, do uso mais recente ao mais antigo. */
  listRecentlyUsedIds(userId: string, query: { until: string; limit: number }): Promise<string[]>
  /** Despesas e entradas não previstas (`status != PLANNED`), da mais recente à mais antiga. */
  listHistory(userId: string, query: HistoryQuery): Promise<MerchantHistoryRow[]>
  saveMemory(userId: string, merchantId: string, patch: MerchantMemoryPatch): Promise<void>
}

export type MerchantsDeps = {
  merchants: MerchantRepository
  /** Hoje ('YYYY-MM-DD') no fuso de negócio. */
  today: () => string
}
