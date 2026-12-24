/** Liga a captura à memória de estabelecimentos (`merchants`, FC2-F2-02). */
import { getMerchantsService } from '@/server/modules/merchants/service'

import type { CaptureMerchantsPort } from '../application/ports'

export const merchantsAdapter: CaptureMerchantsPort = {
  resolve: (userId, description) => getMerchantsService().resolveMerchant(userId, description),
  refresh: (userId, merchantId) => getMerchantsService().refreshMerchantMemory(userId, merchantId),
}
