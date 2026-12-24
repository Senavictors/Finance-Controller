import { randomUUID } from 'node:crypto'
import { prisma } from '@/server/db'
import { PrismaCardsRepository } from '@/server/modules/cards/infra/prisma-cards-repository'
import { getDebtsDeps } from '@/server/modules/debts/infra/default-deps'
import { getLedgerService } from '@/server/modules/ledger/service'
import type { GoalsDeps } from '../application/ports'
import { createPrismaGoalRepository } from './goal-repository'

let deps: GoalsDeps | undefined

/** Dependências ligadas ao Prisma real: usadas por rotas, telas, bot e MCP. */
export function getGoalsDeps(): GoalsDeps {
  deps ??= {
    goals: createPrismaGoalRepository(prisma),
    ledger: getLedgerService(),
    debts: getDebtsDeps(),
    cards: {
      repo: new PrismaCardsRepository(prisma),
      clock: () => new Date(),
      uuid: () => randomUUID(),
    },
    categories: {
      exists: async (userId, id) => (await prisma.category.count({ where: { id, userId } })) > 0,
    },
    clock: () => new Date(),
    newId: () => randomUUID(),
  }
  return deps
}
