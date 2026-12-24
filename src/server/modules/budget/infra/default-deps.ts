import { prisma } from '@/server/db'
import { getIncomeService } from '@/server/modules/income/infra/income-service'
import type { BudgetDeps } from '../application/ports'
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
