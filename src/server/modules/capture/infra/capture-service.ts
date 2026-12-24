import { prisma } from '@/server/db'
import { createPrismaAccountRepository } from '@/server/modules/accounts'
import { getCardsService } from '@/server/modules/cards/service'
import { prismaCategoryRepository } from '@/server/modules/categories/infra/default-repository'
import { getLedgerService } from '@/server/modules/ledger/service'
import { adoptOccurrence, matchIncomingTransaction } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'
import { getRulesService } from '@/server/modules/rules/service'
import { createCaptureService, type CaptureService } from '../application/capture-service'
import { merchantsAdapter } from './merchants-adapter'
import {
  createCycleSettingsReader,
  createHistoryReader,
  createPurchaseReader,
} from './prisma-readers'

let service: CaptureService | undefined

/** Serviço de captura ligado ao Prisma, ao ledger e aos cartões reais. */
export function getCaptureService(): CaptureService {
  service ??= createCaptureService({
    ledger: getLedgerService(),
    cards: getCardsService(),
    accounts: createPrismaAccountRepository(prisma),
    categories: prismaCategoryRepository,
    purchases: createPurchaseReader(prisma),
    history: createHistoryReader(prisma),
    cycleSettings: createCycleSettingsReader(prisma),
    merchants: merchantsAdapter,
    matchPlanned: (userId, id) => matchIncomingTransaction(userId, id, getRecurringDeps()),
    adoptOccurrence: async (userId, id) => {
      const outcome = await adoptOccurrence(userId, id, getRecurringDeps())
      // O previsto saiu da fatura: recalcula o cache que as projeções leem.
      if (outcome.applied) await getCardsService().syncCardStatuses({ userId })
      return outcome
    },
    rules: getRulesService(),
    clock: () => new Date(),
  })
  return service
}
