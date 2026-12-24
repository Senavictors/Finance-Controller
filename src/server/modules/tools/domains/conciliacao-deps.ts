/** Dependências reais das tools de conciliação (abre conexão ao importar). */
import { randomUUID } from 'node:crypto'

import { prisma } from '@/server/db'
import { PrismaCardsRepository } from '@/server/modules/cards/infra/prisma-cards-repository'
import { getCardsService } from '@/server/modules/cards/service'
import { getLedgerService } from '@/server/modules/ledger/service'
import {
  applyCardPaymentSuggestion,
  applyTransferSuggestion,
  listSuggestions,
  type MatchingDeps,
} from '@/server/modules/matching'
import { applyMatch } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

import type { ConciliacaoDeps } from './conciliacao'

let deps: ConciliacaoDeps | undefined

export function getConciliacaoDeps(): ConciliacaoDeps {
  if (deps) return deps
  const ledger = getLedgerService()
  const recurring = getRecurringDeps()
  const matching: MatchingDeps = {
    ledger,
    cards: {
      ledger,
      repo: new PrismaCardsRepository(prisma),
      clock: () => new Date(),
      uuid: () => randomUUID(),
    },
    listStatements: (userId, accountId) => getCardsService().listStatements({ userId }, accountId),
    hasDependents: (ids, tx) => recurring.repo.hasDependents(ids, tx),
  }
  deps = {
    suggest: (userId, period) => listSuggestions(matching, userId, period),
    applyTransfer: (userId, input) => applyTransferSuggestion(matching, userId, input),
    applyCardPayment: (userId, input) => applyCardPaymentSuggestion(matching, userId, input),
    applyMatch: (userId, input) => applyMatch(userId, input, recurring),
  }
  return deps
}
