import { listMerchantMemory, type MerchantMemoryList } from './list-merchant-memory'
import type { MerchantsDeps } from './ports'
import { refreshMerchantMemory } from './refresh-merchant-memory'
import { resolveMerchant } from './resolve-merchant'

export type MerchantsService = {
  resolveMerchant(userId: string, description: string): Promise<{ id: string; key: string } | null>
  refreshMerchantMemory(userId: string, merchantId: string): Promise<void>
  listMerchantMemory(userId: string, today: string): Promise<MerchantMemoryList>
}

export function createMerchantsService(deps: MerchantsDeps): MerchantsService {
  return {
    resolveMerchant: (userId, description) => resolveMerchant(deps, userId, description),
    refreshMerchantMemory: (userId, merchantId) => refreshMerchantMemory(deps, userId, merchantId),
    listMerchantMemory: (userId, today) => listMerchantMemory(deps, userId, today),
  }
}
