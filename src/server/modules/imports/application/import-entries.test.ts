import { describe, expect, it, vi } from 'vitest'

import { LedgerError } from '@/server/modules/ledger'

import { importHashFor, planEntries, type ImportEntryInput } from '../domain/entries'
import { ImportError } from '../domain/errors'
import { importEntries } from './import-entries'
import type { ImportAccountRef, ImportBatchRecord, ImportCategoryRef, ImportDeps } from './ports'

type Created = Parameters<ImportDeps['ledger']['createTransaction']>[1]

function setup(opts: { failOn?: string } = {}) {
  const accounts: ImportAccountRef[] = [{ id: 'acc-1', name: 'Conta Teste', isArchived: false }]
  const categories: ImportCategoryRef[] = [
    { id: 'cat-mercado', key: 'mercado', name: 'Mercado', type: 'EXPENSE', parentId: null },
    { id: 'cat-salario', key: 'salario-clt', name: 'Salário', type: 'INCOME', parentId: null },
  ]
  const created: Created[] = []
  const batches = new Map<string, ImportBatchRecord>()
  const finished: unknown[] = []

  const deps: ImportDeps = {
    createRefund: (userId, input) => deps.ledger.createTransaction({ userId }, input),
    ledger: {
      async createTransaction(_ctx, input) {
        if (created.some((txn) => txn.importHash === input.importHash)) {
          throw new LedgerError('LEDGER_DUPLICATE_KEY', 'duplicado')
        }
        if (opts.failOn && input.description === opts.failOn) {
          throw new LedgerError('LEDGER_AMOUNT_OUT_OF_RANGE', 'Valor inválido.')
        }
        created.push(input)
        return {} as never
      },
    },
    accounts: {
      list: async () => accounts,
      async create(_userId, input) {
        const account = { id: `acc-${accounts.length + 1}`, name: input.name, isArchived: false }
        accounts.push(account)
        return account
      },
    },
    categories: {
      list: async () => categories,
      async create(_userId, input) {
        const category: ImportCategoryRef = {
          id: `cat-${categories.length + 1}`,
          key: `custom-${input.name.toLowerCase()}`,
          name: input.name,
          type: input.type,
          parentId: input.parentId,
        }
        categories.push(category)
        return category
      },
    },
    batches: {
      findByFingerprint: async (_userId, fingerprint) => batches.get(fingerprint) ?? null,
      async create(_userId, input) {
        const record: ImportBatchRecord = {
          id: `batch-${batches.size + 1}`,
          status: 'PENDING',
          newCount: 0,
          duplicateCount: 0,
        }
        batches.set(input.fingerprint, record)
        return record
      },
      async finish(_userId, id, status, counts) {
        finished.push({ id, status, counts })
        for (const record of batches.values()) {
          if (record.id === id) Object.assign(record, { status, newCount: counts.newCount })
        }
      },
      listEntries: async () => [],
      existingHashes: async (_userId, hashes) =>
        new Set(hashes.filter((hash) => created.some((txn) => txn.importHash === hash))),
      listRecent: async () => [],
    },
  }
  return { deps, created, accounts, categories, finished }
}

const entry = (over: Partial<ImportEntryInput> = {}): ImportEntryInput => ({
  externalId: 'x1',
  date: '2030-01-15',
  amountCents: 1250,
  kind: 'expense',
  account: 'conta teste',
  category: 'mercado',
  description: 'Compra sintética',
  ...over,
})

const ctx = { userId: 'user-1' }

describe('planEntries', () => {
  it('traduz despesa, receita e estorno para o ledger', () => {
    const { planned, issues } = planEntries('fonte-teste', [
      entry(),
      entry({ externalId: 'x2', kind: 'income', category: 'salario-clt' }),
      entry({ externalId: 'x3', kind: 'refund', tags: ['pix'] }),
    ])
    expect(issues).toEqual([])
    expect(planned.map((item) => item.ledgerKind)).toEqual(['EXPENSE', 'INCOME', 'ADJUSTMENT'])
    expect(planned[0]!.date.toISOString()).toBe('2030-01-15T12:00:00.000Z')
    expect(planned[0]!.importHash).toBe(importHashFor('fonte-teste', 'x1'))
    expect(planned[2]!.tags).toEqual(['pix', 'estorno'])
  })

  it('aponta os lançamentos inválidos sem derrubar os demais', () => {
    const { planned, issues } = planEntries('fonte-teste', [
      entry(),
      entry({ externalId: 'x1' }),
      entry({ externalId: 'x2', date: '2030-02-30' }),
      entry({ externalId: 'x3', amountCents: 0 }),
      entry({ externalId: 'x4', amountCents: 10.5 }),
      entry({ externalId: 'x5', account: ' ' }),
      entry({ externalId: 'x6', kind: 'outro' as never }),
    ])
    expect(planned).toHaveLength(1)
    expect(issues.map((issue) => issue.index)).toEqual([1, 2, 3, 4, 5, 6])
  })
})

describe('importEntries', () => {
  it('grava pelo ledger com conta, categoria e hash de importação', async () => {
    const { deps, created, finished } = setup()
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      entries: [entry(), entry({ externalId: 'x2', kind: 'income', category: 'Salário' })],
    })

    expect(result).toMatchObject({ imported: 2, duplicates: 0, uncategorized: 0, issues: [] })
    expect(result.period).toEqual({ from: '2030-01-15', to: '2030-01-15' })
    expect(created[0]).toMatchObject({
      accountId: 'acc-1',
      kind: 'EXPENSE',
      amount: 1250,
      categoryId: 'cat-mercado',
      source: 'IMPORT',
      review: 'REVIEWED',
      importBatchId: 'batch-1',
    })
    expect(created[1]).toMatchObject({ kind: 'INCOME', categoryId: 'cat-salario' })
    expect(finished).toHaveLength(1)
  })

  it('reenviar o mesmo lote não duplica nada', async () => {
    const { deps, created } = setup()
    const input = { source: 'fonte-teste', entries: [entry(), entry({ externalId: 'x2' })] }
    await importEntries(deps, ctx, input)
    const again = await importEntries(deps, ctx, input)

    expect(again).toMatchObject({ imported: 0, duplicates: 2 })
    expect(created).toHaveLength(2)
  })

  it('lote novo com lançamento já importado só grava o que falta', async () => {
    const { deps, created } = setup()
    await importEntries(deps, ctx, { source: 'fonte-teste', entries: [entry()] })
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      entries: [entry(), entry({ externalId: 'x2' })],
    })
    expect(result).toMatchObject({ imported: 1, duplicates: 1 })
    expect(created).toHaveLength(2)
  })

  it('conta desconhecida interrompe antes de gravar', async () => {
    const { deps, created } = setup()
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      entries: [entry({ account: 'Outra Conta' })],
    })
    expect(result.unknownAccounts).toEqual(['outra conta'])
    expect(result.imported).toBe(0)
    expect(created).toHaveLength(0)
  })

  it('cria contas e categorias pedidas e não repete as que já existem', async () => {
    const { deps, accounts, categories, created } = setup()
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      accounts: [
        { name: 'Conta Teste', type: 'CHECKING' },
        { name: 'Carteira Nova', type: 'WALLET' },
      ],
      categories: [
        { name: 'Mercado', type: 'EXPENSE' },
        { name: 'Feira', type: 'EXPENSE', parent: 'mercado' },
      ],
      entries: [entry({ account: 'Carteira Nova', category: 'Feira' })],
    })
    expect(result.createdAccounts).toEqual(['Carteira Nova'])
    expect(result.createdCategories).toEqual(['Feira'])
    expect(accounts).toHaveLength(2)
    expect(categories.at(-1)).toMatchObject({ name: 'Feira', parentId: 'cat-mercado' })
    expect(created[0]).toMatchObject({ accountId: 'acc-2', categoryId: categories.at(-1)!.id })
  })

  it('categoria desconhecida ou ausente vai para revisão', async () => {
    const { deps, created } = setup()
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      entries: [entry({ category: 'Não existe' }), entry({ externalId: 'x2', category: null })],
    })
    expect(result).toMatchObject({ imported: 2, uncategorized: 2 })
    expect(result.unknownCategories).toEqual(['não existe'])
    expect(created.every((txn) => txn.review === 'NEEDS_REVIEW' && txn.categoryId === null)).toBe(
      true,
    )
  })

  it('dryRun conta sem gravar nem criar nada', async () => {
    const { deps, created, accounts } = setup()
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      dryRun: true,
      accounts: [{ name: 'Carteira Nova', type: 'WALLET' }],
      entries: [entry(), entry({ externalId: 'x2', account: 'Carteira Nova' })],
    })
    expect(result).toMatchObject({ dryRun: true, imported: 2, batchId: null })
    expect(result.createdAccounts).toEqual(['Carteira Nova'])
    expect(created).toHaveLength(0)
    expect(accounts).toHaveLength(1)
  })

  it('dryRun prevê quantos novos entram sem categoria (ausente ou desconhecida)', async () => {
    const { deps } = setup()
    await importEntries(deps, ctx, {
      source: 'fonte-teste',
      entries: [entry({ externalId: 'ja-entrou', category: null })],
    })
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      dryRun: true,
      categories: [{ name: 'Feira', type: 'EXPENSE' }],
      entries: [
        entry({ externalId: 'ja-entrou', category: null }),
        entry({ externalId: 'a' }),
        entry({ externalId: 'b', category: null }),
        entry({ externalId: 'c', category: 'Não Existe' }),
        entry({ externalId: 'd', category: 'feira' }),
      ],
    })
    expect(result).toMatchObject({ imported: 4, duplicates: 1, uncategorized: 2 })
  })

  it('lote vindo de arquivo registra tipo, conta e rótulo', async () => {
    const { deps } = setup()
    const createBatch = vi.spyOn(deps.batches, 'create')
    await importEntries(deps, ctx, {
      source: 'fonte-teste',
      entries: [entry()],
      batch: { kind: 'OFX', accountId: 'acc-1', label: 'Extrato OFX' },
    })
    expect(createBatch).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ kind: 'OFX', accountId: 'acc-1', label: 'Extrato OFX' }),
    )
  })

  it('falha de um lançamento vira problema e os outros entram', async () => {
    const { deps, created } = setup({ failOn: 'Quebra' })
    const result = await importEntries(deps, ctx, {
      source: 'fonte-teste',
      entries: [entry(), entry({ externalId: 'x2', description: 'Quebra' })],
    })
    expect(result.imported).toBe(1)
    expect(result.issues).toEqual([{ index: -1, externalId: 'x2', message: 'Valor inválido.' }])
    expect(created).toHaveLength(1)
  })

  it('recusa source inválido, lote vazio e lote grande demais', async () => {
    const { deps } = setup()
    await expect(
      importEntries(deps, ctx, { source: 'Com Espaço', entries: [entry()] }),
    ).rejects.toBeInstanceOf(ImportError)
    await expect(
      importEntries(deps, ctx, { source: 'fonte-teste', entries: [] }),
    ).rejects.toMatchObject({ code: 'IMPORT_EMPTY' })
    await expect(
      importEntries(deps, ctx, {
        source: 'fonte-teste',
        entries: Array.from({ length: 2001 }, (_, i) => entry({ externalId: `x${i}` })),
      }),
    ).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' })
  })
})
