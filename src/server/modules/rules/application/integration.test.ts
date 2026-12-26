/** Regras ligadas à importação e à captura (FC2-F4-03). Dados sintéticos. */
import { describe, expect, it } from 'vitest'

import { draft, makeCaptureEnv, USER } from '@/server/modules/capture/application/test-helpers'
import { createCaptureService } from '@/server/modules/capture/application/capture-service'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import type { ImportDeps } from '@/server/modules/imports/application/ports'

import { createInMemoryRuleRepository } from '../infra/in-memory-rule-repository'
import { createRulesService } from './rules-service'

async function rulesFor(userId: string, categoryId: string) {
  const rules = createRulesService({
    rules: createInMemoryRuleRepository(),
    categories: {
      listByUser: async () => [{ id: categoryId, type: 'EXPENSE', isArchived: false }],
    },
    transactions: { list: async () => [], apply: async () => {} },
    merchants: { resolve: async () => null },
    clock: () => new Date('2030-01-01T12:00:00.000Z'),
  })
  await rules.createRule(userId, {
    name: 'sintetico-padaria',
    conditions: { field: 'merchantKey', op: 'contains', value: 'padaria' },
    actions: [
      { type: 'setCategory', categoryId },
      { type: 'addTags', tags: ['cafe'] },
    ],
  })
  return rules
}

describe('importação com regras', () => {
  it('categoriza o que chega sem categoria sem mudar o importHash', async () => {
    const created: Array<Record<string, unknown>> = []
    const deps: ImportDeps = {
      createRefund: (userId, input) => deps.ledger.createTransaction({ userId }, input),
      ledger: {
        async createTransaction(_ctx, input) {
          created.push({ ...input })
          return {} as never
        },
      },
      accounts: {
        list: async () => [{ id: 'a1', name: 'sintetico-conta', isArchived: false }],
        create: async () => ({ id: 'a2', name: 'x', isArchived: false }),
      },
      categories: {
        list: async () => [
          { id: 'c1', key: 'padaria', name: 'Padaria', type: 'EXPENSE', parentId: null },
          { id: 'c2', key: 'outros', name: 'Outros', type: 'EXPENSE', parentId: null },
        ],
        create: async () => {
          throw new Error('não usado')
        },
      },
      batches: {
        findByFingerprint: async () => null,
        create: async () => ({ id: 'b1', status: 'PENDING', newCount: 0, duplicateCount: 0 }),
        finish: async () => {},
        listEntries: async () => [],
        existingHashes: async () => new Set(),
        listRecent: async () => [],
      },
      rules: await rulesFor('u1', 'c1'),
    }
    const base = {
      date: '2030-01-15',
      amountCents: 900,
      kind: 'expense' as const,
      account: 'sintetico-conta',
      description: 'PAG*PADARIA SINTETICA',
    }
    const input = {
      source: 'sintetico-lote',
      entries: [
        { ...base, externalId: '1' },
        { ...base, externalId: '2', category: 'outros' },
      ],
    }

    const preview = await importEntries(deps, { userId: 'u1' }, { ...input, dryRun: true })
    expect(preview.uncategorized).toBe(0)

    const result = await importEntries(deps, { userId: 'u1' }, input)
    expect(result.uncategorized).toBe(0)
    expect(created[0]).toMatchObject({
      categoryId: 'c1',
      categorySource: 'RULE',
      review: 'REVIEWED',
      tags: ['cafe'],
    })
    expect(created[1]).toMatchObject({ categoryId: 'c2', categorySource: 'IMPORT' })
    const withoutRules = { ...deps, rules: undefined }
    await importEntries(withoutRules, { userId: 'u1' }, input)
    expect(created[2]!.importHash).toBe(created[0]!.importHash)
  })
})

describe('captura com regras', () => {
  const capture = async (categoryId: string | null) => {
    const env = makeCaptureEnv()
    const service = createCaptureService({ ...env.deps, rules: await rulesFor(USER, 'food') })
    await service.createFromDraft(USER, draft({ description: 'Padaria sintetica', categoryId }))
    return [...env.ledgerRepo.txns.values()][0]!
  }

  it('usa a regra quando não há categoria', async () => {
    expect(await capture(null)).toMatchObject({
      categoryId: 'food',
      categorySource: 'RULE',
      tags: ['cafe'],
    })
  })

  it('não sobrescreve a categoria informada', async () => {
    const txn = await capture('food')
    expect(txn.categorySource).not.toBe('RULE')
  })
})
