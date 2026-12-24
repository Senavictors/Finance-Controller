/**
 * Estado de revisão ligado ao ledger. A leitura do "adiar" vem direto da tabela; a escrita só
 * pelo ledger: usa `uow.setReviewState` quando ele existir (hoje não existe, ver docs/ui/inbox.md).
 */
import type { PrismaClient } from '@/generated/prisma/client'
import type { LedgerUnitOfWork } from '@/server/modules/ledger'

import type { ReviewStatePatch, ReviewStateStore } from '../application/ports'

type ReviewCapableUow = LedgerUnitOfWork & {
  setReviewState?: (id: string, patch: ReviewStatePatch) => Promise<unknown>
}

export function createReviewStateStore(
  prisma: Pick<PrismaClient, 'transaction'>,
): ReviewStateStore {
  return {
    async snoozes(userId) {
      const rows = await prisma.transaction.findMany({
        where: { userId, review: 'NEEDS_REVIEW', reviewSnoozedUntil: { not: null } },
        select: { id: true, reviewSnoozedUntil: true },
      })
      return new Map(rows.map((row) => [row.id, row.reviewSnoozedUntil!]))
    },
    canWrite: (uow: ReviewCapableUow) => typeof uow.setReviewState === 'function',
    async write(uow: ReviewCapableUow, id, patch) {
      await uow.setReviewState!(id, patch)
    },
  }
}
