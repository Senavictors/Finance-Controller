/** Planejamento ligado aos serviços reais (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { createRunOnce } from '@/server/modules/idempotency'
import { createPrismaIdempotencyRepository } from '@/server/modules/idempotency/infra/prisma-idempotency-repository'
import { getAccountsService } from '@/server/modules/accounts/service'
import {
  getAvailable,
  getBudgetCycle,
  getFlex,
  removeBudgetLine,
  upsertBudgetCycle,
  upsertBudgetLine,
  calendarDayInZone,
} from '@/server/modules/budget'
import { getAvailableDeps, getBudgetDeps } from '@/server/modules/budget/infra/default-deps'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { listDebts } from '@/server/modules/debts'
import { getDebtsDeps } from '@/server/modules/debts/infra/default-deps'
import {
  addContribution,
  archiveGoal,
  convertWishToPurchase,
  createGoal,
  listGoals,
  reorderPriorities,
  updateGoal,
} from '@/server/modules/goals'
import { getGoalsDeps } from '@/server/modules/goals/infra/default-deps'
import {
  confirmPlanned,
  createSeries,
  deactivateSeries,
  listOutstanding,
  listSeries,
  updateSeries,
} from '@/server/modules/recurring'
import { runDailyJob } from '@/server/modules/recurring/application/run-daily-job'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

import type { PlanejamentoDeps } from './planejamento'

let deps: PlanejamentoDeps | undefined

export function getPlanejamentoDeps(): PlanejamentoDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  deps = {
    runOnce: createRunOnce(createPrismaIdempotencyRepository(prisma)),
    today: () => calendarDayInZone(new Date()),
    async listAccounts(userId) {
      const { accounts } = await getAccountsService().listAccounts(userId, {
        includeArchived: true,
      })
      return accounts.map(({ id, name, isArchived }) => ({ id, name, isArchived }))
    },
    async listCategories(userId) {
      return (await categories.listByUser(userId))
        .filter((row) => !row.isArchived)
        .map(({ id, key, name }) => ({ id, key, name }))
    },
    async listDebts(userId) {
      const { debts } = await listDebts(userId, { now: new Date() }, getDebtsDeps())
      return debts.map(({ id, name }) => ({ id, name }))
    },
    getAvailable: (userId, today) => getAvailable(userId, { today }, getAvailableDeps()),

    listSeries: (userId, activeOnly) => listSeries(userId, { activeOnly }, getRecurringDeps()),
    createSeries: (userId, input) => createSeries(userId, input, getRecurringDeps()),
    updateSeries: (userId, id, input) => updateSeries(userId, id, input, getRecurringDeps()),
    deactivateSeries: (userId, id) => deactivateSeries(userId, id, getRecurringDeps()),
    listOutstanding: (userId, today) => listOutstanding(userId, today, getRecurringDeps()),
    runDailyJob: (userId) => runDailyJob(getRecurringDeps(), { userId }),
    confirmPlanned: (userId, input) => confirmPlanned(userId, input, getRecurringDeps()),

    listGoals: async (userId, options) => (await listGoals(userId, options, getGoalsDeps())).goals,
    createGoal: (userId, input) => createGoal(userId, input, getGoalsDeps()),
    updateGoal: (userId, id, input) => updateGoal(userId, id, input, getGoalsDeps()),
    archiveGoal: (userId, id) => archiveGoal(userId, id, getGoalsDeps()),
    addContribution: (userId, id, input) => addContribution(userId, id, input, getGoalsDeps()),
    reorderPriorities: async (userId, orderedIds) =>
      (await reorderPriorities(userId, orderedIds, getGoalsDeps())).goals,
    convertWishToPurchase: (userId, id, input) =>
      convertWishToPurchase(userId, id, input, getGoalsDeps()),

    getBudgetCycle: (userId, today) => getBudgetCycle(userId, { today }, getBudgetDeps()),
    getFlex: (userId, today) => getFlex(userId, { today }, getBudgetDeps()),
    upsertBudgetCycle: (userId, input) => upsertBudgetCycle(userId, input, getBudgetDeps()),
    upsertBudgetLine: (userId, input) => upsertBudgetLine(userId, input, getBudgetDeps()),
    removeBudgetLine: (userId, id, today) => removeBudgetLine(userId, id, getBudgetDeps(), today),
  }
  return deps
}
