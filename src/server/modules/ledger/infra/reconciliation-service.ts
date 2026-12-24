import { randomUUID } from 'node:crypto'
import { prisma } from '@/server/db'
import {
  createReconciliationService,
  type ReconciliationService,
} from '../application/reconciliation-service'
import { PrismaLedgerRepository } from './prisma-ledger-repository'
import { PrismaReconciliationRepository } from './prisma-reconciliation-repository'

let service: ReconciliationService | undefined

/** Conferência de saldo ligada ao Prisma real e ao relógio do sistema. */
export function getReconciliationService(): ReconciliationService {
  service ??= createReconciliationService({
    repo: new PrismaLedgerRepository(prisma),
    reconciliations: new PrismaReconciliationRepository(prisma),
    clock: () => new Date(),
    uuid: () => randomUUID(),
  })
  return service
}
