/** Inbox ligado ao Prisma real; separado de `./index` para os testes não carregarem o banco. */
import { randomUUID } from 'node:crypto'

import { todayInBusinessZone } from '@/lib/period'
import { prisma } from '@/server/db'
import { getAccountsService } from '@/server/modules/accounts/service'
import { PrismaCardsRepository } from '@/server/modules/cards/infra/prisma-cards-repository'
import { getCardsService } from '@/server/modules/cards/service'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { getLedgerService } from '@/server/modules/ledger/service'
import { listSuggestions, type MatchingDeps } from '@/server/modules/matching'
import { getMerchantsService } from '@/server/modules/merchants/service'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'
import { getRulesService } from '@/server/modules/rules/service'

import { createReviewService, type ReviewService } from './application/review-service'
import { createReviewStateStore } from './infra/review-state'

let service: ReviewService | undefined

export function getReviewService(): ReviewService {
  if (service) return service
  const ledger = getLedgerService()
  const categories = createPrismaCategoryRepository(prisma)
  const matching: MatchingDeps = {
    ledger,
    cards: {
      ledger,
      repo: new PrismaCardsRepository(prisma),
      clock: () => new Date(),
      uuid: () => randomUUID(),
    },
    listStatements: (userId, accountId) => getCardsService().listStatements({ userId }, accountId),
    hasDependents: (ids, tx) => getRecurringDeps().repo.hasDependents(ids, tx),
  }
  service = createReviewService({
    ledger,
    state: createReviewStateStore(prisma),
    categories,
    accounts: {
      async list(userId) {
        const result = await getAccountsService().listAccounts(userId, { includeArchived: true })
        return result.accounts.map(({ id, name }) => ({ id, name }))
      },
    },
    rules: getRulesService(),
    merchants: {
      memory: (userId, today) => getMerchantsService().listMerchantMemory(userId, today),
      refresh: (userId, id) => getMerchantsService().refreshMerchantMemory(userId, id),
    },
    async transferCandidates(userId, period) {
      const found = await listSuggestions(matching, userId, period)
      return new Set([
        ...found.transfers.flatMap((t) => [t.outgoing.id, t.incoming.id]),
        ...found.payments.map((p) => p.payment.id),
      ])
    },
    today: () => todayInBusinessZone(),
  })
  return service
}
