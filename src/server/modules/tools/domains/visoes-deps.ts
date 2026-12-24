/** Dependências reais das tools de visões (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { calendarDayInZone, getPlan } from '@/server/modules/budget'
import { getPlanDeps } from '@/server/modules/budget/infra/default-deps'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { getFinancialReport, listReportTxns } from '@/server/modules/reports/service'

import type { VisoesDeps } from './visoes'

export type { VisoesDeps }

let deps: VisoesDeps | undefined

export function getVisoesDeps(): VisoesDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  deps = {
    today: () => calendarDayInZone(new Date()),
    getReport: getFinancialReport,
    listReportTxns,
    getPlan: (userId, today) => getPlan(userId, { today }, getPlanDeps()),
    listCategories: (userId) => categories.listByUser(userId),
  }
  return deps
}
