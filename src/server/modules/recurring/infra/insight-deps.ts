/** Ligação das análises de recorrência ao Prisma real (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { getBudgetCycle } from '@/server/modules/budget'
import { getBudgetDeps } from '@/server/modules/budget/infra/default-deps'
import { listPendingDebtObligations } from '@/server/modules/debts'
import { getDebtsDeps } from '@/server/modules/debts/infra/default-deps'

import type { RecurrenceInsightDeps } from '../application/insight-ports'
import { createPrismaDismissalRepository } from './prisma-dismissal-repository'
import { createPrismaRecurrenceReader } from './prisma-recurrence-reader'
import { createPrismaSeriesRepository } from './prisma-series-repository'

let deps: RecurrenceInsightDeps | undefined

export function getRecurrenceInsightDeps(): RecurrenceInsightDeps {
  deps ??= {
    reader: createPrismaRecurrenceReader(prisma),
    series: createPrismaSeriesRepository(prisma),
    dismissals: createPrismaDismissalRepository(prisma),
    clock: () => new Date(),
    resolveCycle: async (userId, today) =>
      (await getBudgetCycle(userId, { today }, getBudgetDeps())).cycle,
    listDebtObligations: (userId, options) =>
      listPendingDebtObligations(userId, options, getDebtsDeps()),
  }
  return deps
}
