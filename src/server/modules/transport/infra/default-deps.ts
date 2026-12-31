import { getBudgetDeps } from '@/server/modules/budget/infra/default-deps'
import { prismaCategoryRepository } from '@/server/modules/categories/infra/default-repository'
import { getIncomeService } from '@/server/modules/income/infra/income-service'
import { getLedgerService } from '@/server/modules/ledger/service'
import type { TransportDeps } from '../application/ports'

let deps: TransportDeps | undefined

/** Dependências ligadas ao Prisma real: tela, ações e tools. */
export function getTransportDeps(): TransportDeps {
  deps ??= {
    budget: getBudgetDeps(),
    categories: {
      listCategories: (userId) => prismaCategoryRepository.listByUser(userId),
    },
    income: getIncomeService(),
    ledger: getLedgerService(),
  }
  return deps
}
