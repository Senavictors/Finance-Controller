import { prisma } from '@/server/db'
import { listPendingDebtObligations } from '@/server/modules/debts'
import { getDebtsDeps } from '@/server/modules/debts/infra/default-deps'
import { getIncomeService } from '@/server/modules/income/infra/income-service'
import type { AvailableDeps, BudgetDeps } from '../application/ports'
import { createPrismaAvailableReader } from './available-repository'
import { createPrismaBudgetRepository } from './budget-repository'

let deps: BudgetDeps | undefined

/**
 * Dependências ligadas ao Prisma real e ao serviço de renda (abre conexão ao importar
 * `@/server/db`): usadas por rotas, bot e MCP. Testes usam o repositório em memória.
 */
export function getBudgetDeps(): BudgetDeps {
  deps ??= { repo: createPrismaBudgetRepository(prisma), income: getIncomeService() }
  return deps
}

let availableDeps: AvailableDeps | undefined

/** Dependências da engine Disponível (`getAvailable`): leituras Prisma, orçamento e dívidas. */
export function getAvailableDeps(): AvailableDeps {
  availableDeps ??= {
    budget: getBudgetDeps(),
    reader: createPrismaAvailableReader(prisma),
    listDebtObligations: (userId, options) =>
      listPendingDebtObligations(userId, options, getDebtsDeps()),
  }
  return availableDeps
}
