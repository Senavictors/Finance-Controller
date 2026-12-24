/** Dependências das tools de cartão ligadas ao Prisma real (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { createRunOnce } from '@/server/modules/idempotency'
import { createPrismaIdempotencyRepository } from '@/server/modules/idempotency/infra/prisma-idempotency-repository'
import { PrismaCardsRepository } from '@/server/modules/cards/infra/prisma-cards-repository'
import { getCardsService } from '@/server/modules/cards/service'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { adoptOccurrence } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

import type { CartoesDeps } from './cartoes'

let deps: CartoesDeps | undefined

export function getCartoesDeps(): CartoesDeps {
  if (deps) return deps
  const repo = new PrismaCardsRepository(prisma)
  const categories = createPrismaCategoryRepository(prisma)
  const cards = getCardsService()
  deps = {
    runOnce: createRunOnce(createPrismaIdempotencyRepository(prisma)),
    listAccounts: (userId) => repo.listAccounts(userId),
    async listCategories(userId) {
      return (await categories.listByUser(userId)).filter((row) => !row.isArchived)
    },
    listPurchases: (userId, accountId) => repo.listPurchases(userId, accountId),
    getCardOverview: (userId, accountId) => cards.getCardOverview({ userId }, accountId),
    listStatements: (userId, accountId) => cards.listStatements({ userId }, accountId),
    getStatementDetail: (userId, statementId) => cards.getStatementDetail({ userId }, statementId),
    createCardPurchase: (userId, input) => cards.createCardPurchase({ userId }, input),
    deleteCardPurchase: (userId, purchaseId) => cards.deleteCardPurchase({ userId }, purchaseId),
    async adoptOccurrence(userId, transactionId) {
      const { applied } = await adoptOccurrence(userId, transactionId, getRecurringDeps())
      // O previsto saiu da fatura: recalcula o cache que as projeções leem.
      if (applied) await cards.syncCardStatuses({ userId })
    },
    payStatement: (userId, input) => cards.payStatement({ userId }, input),
    moveTransactionToStatement: (userId, input) =>
      cards.moveTransactionToStatement({ userId }, input),
    refundCardTransaction: (userId, input) => cards.refundCardTransaction({ userId }, input),
    advanceInstallments: (userId, input) => cards.advanceInstallments({ userId }, input),
    rebuildCardStatements: (userId, input) => cards.rebuildCardStatements({ userId }, input),
  }
  return deps
}
