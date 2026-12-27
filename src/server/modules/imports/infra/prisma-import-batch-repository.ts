import type { Prisma, PrismaClient } from '@/generated/prisma/client'
import { prismaClientOf } from '@/server/modules/ledger'

import type { ImportBatchRecord, ImportBatchRepository, MergeLogEntry } from '../application/ports'

const HASH_CHUNK = 500

function toRecord(row: {
  id: string
  status: ImportBatchRecord['status']
  newCount: number
  duplicateCount: number
  mergeLog?: unknown
}): ImportBatchRecord {
  return {
    mergeLog: Array.isArray(row.mergeLog) ? (row.mergeLog as MergeLogEntry[]) : [],
    id: row.id,
    status: row.status,
    newCount: row.newCount,
    duplicateCount: row.duplicateCount,
  }
}

/**
 * Lotes de importação (`import_batches`). O lote normalizado não tem formato de arquivo próprio
 * no enum `ImportKind`: é registrado como `CSV`, com o `source` em `fileLabel` (ADR-033).
 * O lote que vem de arquivo (FC2-F4-01) traz o tipo real, a conta e um rótulo genérico.
 * Lê `transactions` só para conferir hashes; quem grava lançamentos é o ledger.
 */
export function createPrismaImportBatchRepository(db: PrismaClient): ImportBatchRepository {
  return {
    async findByFingerprint(userId, fingerprint) {
      const row = await db.importBatch.findUnique({
        where: { userId_fileSha256: { userId, fileSha256: fingerprint } },
      })
      return row ? toRecord(row) : null
    },

    async create(userId, input) {
      const row = await db.importBatch.create({
        data: {
          userId,
          kind: input.kind ?? 'CSV',
          accountId: input.accountId ?? null,
          fileSha256: input.fingerprint,
          fileLabel: input.label,
          totalRows: input.totalRows,
          status: 'PENDING',
        },
      })
      return toRecord(row)
    },

    async finish(userId, id, status, counts) {
      await db.importBatch.updateMany({
        where: { id, userId },
        data: {
          status,
          totalRows: counts.totalRows,
          newCount: counts.newCount,
          duplicateCount: counts.duplicateCount,
          errorCount: counts.errorCount,
          periodStart: counts.periodStart,
          periodEnd: counts.periodEnd,
          errorLog: (counts.errorLog ?? undefined) as Prisma.InputJsonValue | undefined,
          mergedManualCount: counts.mergedManualCount,
          ambiguousCount: counts.ambiguousCount,
          mergeLog: counts.mergeLog as unknown as Prisma.InputJsonValue | undefined,
        },
      })
    },

    async appendMergeLog(userId, id, entries, tx) {
      const client = tx ? prismaClientOf(tx) : db
      const row = await client.importBatch.findFirst({
        where: { id, userId },
        select: { mergeLog: true },
      })
      if (!row) return
      const log = Array.isArray(row.mergeLog) ? row.mergeLog : []
      await client.importBatch.updateMany({
        where: { id, userId },
        data: { mergeLog: [...log, ...entries] as unknown as Prisma.InputJsonValue },
      })
    },

    async reopen(userId, id) {
      await db.importBatch.updateMany({
        where: { id, userId },
        data: { status: 'PENDING', mergeLog: [] },
      })
    },

    async existingHashes(userId, hashes) {
      const found = new Set<string>()
      for (let start = 0; start < hashes.length; start += HASH_CHUNK) {
        const rows = await db.transaction.findMany({
          where: { userId, importHash: { in: hashes.slice(start, start + HASH_CHUNK) } },
          select: { importHash: true },
        })
        for (const row of rows) if (row.importHash) found.add(row.importHash)
      }
      return found
    },

    async listEntries(userId, { accountIds, from, to }) {
      if (accountIds.length === 0) return []
      const rows = await db.transaction.findMany({
        where: { userId, accountId: { in: [...accountIds] }, date: { gte: from, lte: to } },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        include: {
          importBatch: { select: { accountId: true } },
          expenseAllocations: { select: { id: true }, take: 1 },
        },
      })
      return rows.map((row) => ({
        id: row.id,
        accountId: row.accountId,
        date: row.date,
        amount: row.amount,
        status: row.status,
        source: row.source,
        seriesId: row.seriesId,
        description: row.description,
        rawDescription: row.rawDescription,
        notes: row.notes,
        importHash: row.importHash,
        // Só o lote de arquivo grava a conta no lote (ADR-033).
        fromFile: Boolean(row.importBatch?.accountId),
        kind: row.kind,
        tags: row.tags,
        refundOfId: row.refundOfId,
        hasRefundPart: row.expenseAllocations.length > 0,
        transferId: row.transferId,
      }))
    },

    async listRecent(userId, limit) {
      const rows = await db.importBatch.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { account: { select: { name: true } } },
      })
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        label: row.fileLabel,
        accountName: row.account?.name ?? null,
        createdAt: row.createdAt.toISOString(),
        periodStart: row.periodStart?.toISOString().slice(0, 10) ?? null,
        periodEnd: row.periodEnd?.toISOString().slice(0, 10) ?? null,
        totalRows: row.totalRows,
        newCount: row.newCount,
        duplicateCount: row.duplicateCount,
        errorCount: row.errorCount,
        status: row.status,
      }))
    },
  }
}
