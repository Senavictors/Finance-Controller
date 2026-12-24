/**
 * Instância do serviço de merchants ligada ao Prisma real e ao relógio do sistema. Separado de
 * `./index` para que o cliente React e os testes não carreguem o cliente do banco.
 */
import { todayInBusinessZone } from '@/lib/period'
import { prisma } from '@/server/db'

import { createMerchantsService, type MerchantsService } from './application/merchants-service'
import { createPrismaMerchantRepository } from './infra/prisma-merchant-repository'

let service: MerchantsService | undefined

export function getMerchantsService(): MerchantsService {
  service ??= createMerchantsService({
    merchants: createPrismaMerchantRepository(prisma),
    today: () => todayInBusinessZone(),
  })
  return service
}
