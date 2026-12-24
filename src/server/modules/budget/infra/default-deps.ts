import { prisma } from '@/server/db'
import { getAccountsService } from '@/server/modules/accounts/service'
import { listCategoryTree } from '@/server/modules/categories'
import { prismaCategoryRepository } from '@/server/modules/categories/infra/default-repository'
import { getDebtDetail, listDebts, listPendingDebtObligations } from '@/server/modules/debts'
import { getDebtsDeps } from '@/server/modules/debts/infra/default-deps'
import { listGoals } from '@/server/modules/goals'
import { getGoalsDeps } from '@/server/modules/goals/infra/default-deps'
import { getIncomeService } from '@/server/modules/income/infra/income-service'
import { listOutstanding, listSeries } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'
import type { PlanDeps } from '../application/get-plan'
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

let planDeps: PlanDeps | undefined

/** Dependências da tela Planejar (`getPlan`): leituras pela API pública de cada módulo. */
export function getPlanDeps(): PlanDeps {
  planDeps ??= {
    budget: getBudgetDeps(),
    income: getIncomeService(),
    listSeries: (userId, today) =>
      listSeries(userId, { today, activeOnly: true }, getRecurringDeps()),
    listOutstanding: (userId, today) => listOutstanding(userId, today, getRecurringDeps()),
    listDebts: (userId, now) => listDebts(userId, { now }, getDebtsDeps()),
    listDebtInstallments: async (userId, loanId, now) =>
      (await getDebtDetail(userId, loanId, { now }, getDebtsDeps())).installments,
    listGoals: async (userId, now) => (await listGoals(userId, { now }, getGoalsDeps())).goals,
    listAccounts: async (userId) =>
      (await getAccountsService().listAccounts(userId, { includeArchived: true })).accounts,
    listCategories: async (userId) =>
      (await listCategoryTree(userId, {}, { categories: prismaCategoryRepository })).flatMap(
        (node) => [node, ...node.children],
      ),
  }
  return planDeps
}
