/**
 * API pública do módulo `merchants` (FC2-F2-02). Pura: não importa `@/server/db`, então pode ser
 * usada no cliente React. A instância ligada ao Prisma vem de `./service`.
 */
export { merchantDisplayName, normalizeMerchantKey } from './domain/normalize-merchant'
export { enrichDraft, type EnrichInput } from './domain/enrich-draft'
export { computeMemory } from './domain/compute-memory'
export type {
  AccountUsage,
  CategoryRef,
  CategorySuggestion,
  ComputedMemory,
  EnrichedDraft,
  MerchantHistoryEntry,
  MerchantMemory,
  MerchantNature,
  RecentMerchant,
} from './domain/types'
export { createMerchantsService, type MerchantsService } from './application/merchants-service'
export type { MerchantMemoryList } from './application/list-merchant-memory'
export type { MerchantRepository, MerchantsDeps } from './application/ports'
