import { randomUUID } from 'node:crypto'
import { prisma } from '@/server/db'
import { getLedgerService } from '@/server/modules/ledger/service'
import type { RecurringDeps } from '../application/ports'
import { createPrismaSeriesRepository } from './prisma-series-repository'

let deps: RecurringDeps | undefined

/** Dependências ligadas ao Prisma real e ao ledger: rotas, cron, captura, bot e MCP. */
export function getRecurringDeps(): RecurringDeps {
  deps ??= {
    repo: createPrismaSeriesRepository(prisma),
    ledger: getLedgerService(),
    clock: () => new Date(),
    newId: () => randomUUID(),
  }
  return deps
}
