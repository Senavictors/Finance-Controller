/** Regras ligadas ao Prisma real; separado de `./index` para os testes não carregarem o banco. */
import { prisma } from '@/server/db'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { getLedgerService } from '@/server/modules/ledger/service'
import { getMerchantsService } from '@/server/modules/merchants/service'

import { createRulesService, type RulesService } from './application/rules-service'
import { createPrismaRuleRepository } from './infra/prisma-rule-repository'

let service: RulesService | undefined

export function getRulesService(): RulesService {
  if (service) return service
  const ledger = getLedgerService()
  service = createRulesService({
    rules: createPrismaRuleRepository(prisma),
    categories: createPrismaCategoryRepository(prisma),
    merchants: {
      resolve: (userId, name) => getMerchantsService().resolveMerchant(userId, name),
    },
    transactions: {
      async list(userId) {
        const items = []
        let cursor: string | undefined
        do {
          const page = await ledger.listTransactions(
            { userId },
            { limit: 100, ...(cursor ? { cursor } : {}) },
          )
          items.push(...page.items)
          cursor = page.nextCursor ?? undefined
        } while (cursor)
        return items
      },
      async apply(userId, id, patch) {
        await ledger.runInTransaction({ userId }, async (uow) => {
          const { skippedFields } = await uow.updateTransaction(id, patch, { actor: 'SYSTEM' })
          if (patch.categoryId && !skippedFields.includes('categoryId')) {
            await uow.setTransactionLinks(id, { categorySource: 'RULE' }, { actor: 'SYSTEM' })
          }
        })
      },
    },
    clock: () => new Date(),
  })
  return service
}
