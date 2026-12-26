/**
 * Tela Importar (FC2-EX-19): duplicado forçável em período conferido, da prévia à gravação,
 * pelo mesmo caminho do navegador (`sendImport` -> rota -> `importFile`).
 */
import { describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

import { sendImport } from '@/components/importar/import-api'
import { importableCount } from '@/components/importar/use-import-flow'
import { importFile } from '@/server/modules/imports/application/import-file'
import type { FileImportDeps } from '@/server/modules/imports/application/ports'
import { importRoute, readImportRequest } from '@/server/modules/imports/http/file-route'
import { createLedgerService, createReconciliationService } from '@/server/modules/ledger'
import {
  InMemoryLedgerRepository,
  InMemoryReconciliationRepository,
  USER,
  day,
} from '@/server/modules/ledger/testing'

const header = vi.hoisted(() => ({ value: null as string | null }))
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers(header.value ? { 'x-permitir-periodo-conferido': header.value } : {}),
}))
vi.mock('@/server/auth', async (original) => ({
  ...(await original<object>()),
  requireAuth: async () => ({ userId: 'user-1' }),
}))

async function setup() {
  const repo = new InMemoryLedgerRepository()
  repo.addAccount({ id: 'a1', userId: USER, type: 'CHECKING', name: 'sintetico-conta' })
  let seq = 0
  const ledgerDeps = {
    repo,
    clock: () => new Date('2026-12-26T15:00:00.000Z'),
    uuid: () => `sintetico-uuid-${++seq}`,
  }
  const ledger = createLedgerService(ledgerDeps)
  await ledger.createTransaction(
    { userId: USER },
    {
      accountId: 'a1',
      kind: 'EXPENSE',
      amount: 1000,
      date: day('2026-09-15'),
      description: 'sintetico-gasto',
    },
  )
  await createReconciliationService({
    ...ledgerDeps,
    reconciliations: new InMemoryReconciliationRepository(repo),
  }).reconcileAccount(
    { userId: USER },
    { accountId: 'a1', asOfDate: day('2026-09-20'), bankBalance: -1000, createAdjustment: true },
  )

  const deps = {
    ledger,
    reconciledUntil: (userId: string, ids: readonly string[]) =>
      ledger.getReconciledUntilByAccount({ userId }, ids),
    accounts: {
      list: async () => [
        { id: 'a1', name: 'sintetico-conta', type: 'CHECKING', isArchived: false },
      ],
    },
    categories: { list: async () => [] },
    batches: {
      findByFingerprint: async () => null,
      create: async () => ({ id: 'batch-1', status: 'PENDING', newCount: 0, duplicateCount: 0 }),
      finish: async () => {},
      existingHashes: async () => new Set<string>(),
      listEntries: async () =>
        [...repo.txns.values()].map((t) => ({ ...t, fromFile: false, seriesId: null })),
    },
  } as unknown as FileImportDeps

  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    header.value = new Headers(init.headers).get('x-permitir-periodo-conferido')
    const request = new Request('http://localhost/api/imports', { ...init, headers: undefined })
    return importRoute(async (ctx) =>
      NextResponse.json(await importFile(deps, ctx, await readImportRequest(request))),
    )
  })
  return { repo }
}

const file = Object.assign(
  new Blob(['Data;Descrição;Valor\n15/09/2026;sintetico-gasto;-10,00\n']),
  { name: 'sintetico.csv' },
)

describe('tela Importar: duplicado forçado em período conferido', () => {
  it('a prévia oferece a liberação; sem ela não entra, com ela grava', async () => {
    const env = await setup()
    const send = async (extra: object) => {
      const outcome = await sendImport({ file, accountId: 'a1', dryRun: false, ...extra })
      if (!outcome.ok) throw new Error(outcome.code)
      return outcome.data
    }

    const preview = await send({ dryRun: true })
    expect(preview.reconciledPeriodEntries).toMatchObject([{ needsForce: true }])
    const forced = [preview.duplicateEntries[0]!.externalId]
    expect(importableCount(preview, forced, false)).toBe(0)
    expect(importableCount(preview, forced, true)).toBe(1)

    const held = await send({ forceDuplicates: forced })
    expect(held).toMatchObject({ counts: { new: 0 }, skippedByReconciledPeriod: 1 })
    const saved = await send({ forceDuplicates: forced, allowReconciledPeriod: true })
    expect(saved.counts.new).toBe(1)
    expect(env.repo.txns.size).toBe(2)
    vi.unstubAllGlobals()
  })
})
