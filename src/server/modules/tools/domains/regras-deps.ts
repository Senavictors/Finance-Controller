/** Dependências reais das tools de regras (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { createRunOnce } from '@/server/modules/idempotency'
import { createPrismaIdempotencyRepository } from '@/server/modules/idempotency/infra/prisma-idempotency-repository'
import { getAccountsService } from '@/server/modules/accounts/service'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { getRulesService } from '@/server/modules/rules/service'

import type { RegrasDeps } from './regras'

let deps: RegrasDeps | undefined

export function getRegrasDeps(): RegrasDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  const accounts = getAccountsService()
  deps = {
    runOnce: createRunOnce(createPrismaIdempotencyRepository(prisma)),
    rules: getRulesService(),
    listCategories: (userId) => categories.listByUser(userId),
    async listAccounts(userId) {
      const result = await accounts.listAccounts(userId, { includeArchived: true })
      return result.accounts.map(({ id, name }) => ({ id, name }))
    },
  }
  return deps
}
