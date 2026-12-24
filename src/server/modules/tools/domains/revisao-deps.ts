/** Dependências reais das tools de revisão (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { createPrismaCategoryRepository } from '@/server/modules/categories'
import { getReviewService } from '@/server/modules/review/service'

import type { RevisaoDeps } from './revisao'

let deps: RevisaoDeps | undefined

export function getRevisaoDeps(): RevisaoDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  deps = {
    review: getReviewService(),
    listCategories: (userId) => categories.listByUser(userId),
  }
  return deps
}
