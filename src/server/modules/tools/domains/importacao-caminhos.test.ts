/** Os caminhos de gravação juntos, sobre o ledger e os cartões reais em memória (FC2-EX-14). */
import { describe, expect, it, vi } from 'vitest'

import { day, makeCardsEnv, USER } from '@/server/modules/cards/application/test-helpers'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import { importFile } from '@/server/modules/imports/application/import-file'
import type { FileImportDeps, UndoImportDeps } from '@/server/modules/imports/application/ports'
import { undoImportBatch } from '@/server/modules/imports/application/undo-batch'
import type { ImportEntryInput } from '@/server/modules/imports/domain/entries'
import { FileImportError } from '@/server/modules/imports/domain/file/types'

import { createLedgerMutations } from '../ledger-mutations'
import { findTool, type ToolDeps } from '../registry'
import { IMPORTACAO_TOOLS, type ImportacaoDeps } from './importacao'

type Result = Record<string, unknown>

function setup() {
  const env = makeCardsEnv({ today: '2026-10-05' })
  const batches = new Map<string, { id: string; accountId: string | null; status: string }>()
  const rows = () => [...env.ledgerRepo.txns.values()]
  const accounts = [
    { id: 'chk', name: 'sintetico-conta', isArchived: false, type: 'CHECKING' as const },
    { id: 'card', name: 'sintetico-cartao', isArchived: false, type: 'CREDIT_CARD' as const },
  ]
  const unused = async () => {
    throw new Error('não usado')
  }
  const fileDeps: FileImportDeps = {
    ledger: env.ledger,
    createRefund: (userId, input) => env.svc.createImportedRefund({ userId }, input),
    accounts: { list: async () => accounts, create: unused },
    categories: { list: async () => [], create: unused },
    batches: {
      findByFingerprint: async () => null,
      async create(_userId, input) {
        const id = `sintetico-lote-${batches.size + 1}`
        batches.set(id, { id, accountId: input.accountId ?? null, status: 'PROCESSED' })
        return { id, status: 'PENDING', newCount: 0, duplicateCount: 0 }
      },
      finish: async () => {},
      existingHashes: async (_userId, hashes) =>
        new Set(hashes.filter((hash) => rows().some((txn) => txn.importHash === hash))),
      listEntries: async (_userId, { accountIds, from, to }) =>
        rows()
          .filter((txn) => accountIds.includes(txn.accountId))
          .filter((txn) => txn.date >= from && txn.date <= to)
          .map((txn) => ({
            ...txn,
            fromFile: Boolean(batches.get(txn.importBatchId ?? '')?.accountId),
          })),
      listRecent: async () => [],
    },
    pdf: {
      async read() {
        throw new FileImportError('PDF_PASSWORD_REQUIRED', 'Este PDF tem senha.')
      },
    },
  }
  const undoDeps: UndoImportDeps = {
    ledger: env.ledger,
    history: {
      listRecent: async () => [],
      findBatch: async (_userId, id) => ({
        id,
        status: batches.get(id)!.status as 'PROCESSED',
        createdAt: new Date(0),
        mergeLog: [],
      }),
      listTransactions: async (_userId, batchId) =>
        rows()
          .filter((txn) => txn.importBatchId === batchId)
          .map((txn) => ({ ...txn, hasDependents: false })),
      markUndone: async (_userId, id) => {
        batches.get(id)!.status = 'UNDONE'
      },
    },
  }
  const deps: ImportacaoDeps = {
    listAccounts: async () => accounts,
    importFile: vi.fn((userId, input) => importFile(fileDeps, { userId }, input)),
    listBatches: async () => [],
    undoBatch: (userId, input) => undoImportBatch(undoDeps, userId, input),
    listCsvMappings: async () => [],
    removeCsvMapping: async () => true,
  }
  const call = (name: string, args: unknown) =>
    IMPORTACAO_TOOLS.find((tool) => tool.name === name)!.run(
      deps,
      { userId: USER },
      args,
    ) as Promise<Result>

  const mapping = {
    delimiter: ';',
    encoding: 'utf-8',
    skipRows: 0,
    hasHeader: false,
    dateColumn: 0,
    dateFormat: 'dd/MM/yyyy',
    descriptionColumn: 1,
    amountMode: 'SIGNED',
    amountColumn: 2,
    invertSign: false,
    decimalSeparator: ',',
  }
  const file = (account: string, lines: string[], dryRun = false) =>
    call('importar_arquivo', {
      account,
      contentBase64: Buffer.from(`${lines.join('\n')}\n`).toString('base64'),
      mapping,
      dryRun,
    })

  const lot = (entries: ImportEntryInput[], dryRun = false) =>
    importEntries(fileDeps, { userId: USER }, { source: 'sintetico-lote', entries, dryRun })
  const entry = (
    externalId: string,
    description: string,
    amountCents: number,
    patch: Partial<ImportEntryInput> = {},
  ): ImportEntryInput => ({
    externalId,
    description,
    amountCents,
    date: '2026-10-01',
    kind: 'expense',
    account: 'sintetico-conta',
    ...patch,
  })
  const manual = (description: string, amount: number) =>
    env.ledger.createTransaction(env.ctx, {
      accountId: 'chk',
      kind: 'EXPENSE',
      amount,
      date: day('2026-10-01'),
      description,
    })
  return { env, deps, call, file, lot, entry, manual, rows }
}

const lines = ['01/10/2026;sintetico mercado;-45,90', '02/10/2026;sintetico posto;-10,00']

describe('duplicados entre caminhos', () => {
  it('lote primeiro, arquivo depois: a prévia aponta e a gravação não duplica', async () => {
    const t = setup()
    await t.lot([t.entry('a', 'Sintetico  Mercado', 4590)])

    const preview = await t.file('sintetico-conta', lines, true)
    expect(preview).toMatchObject({
      previa: true,
      novos: 1,
      jaExistentes: 1,
      duplicados: [{ data: '2026-10-01', valor: -45.9, descricao: 'sintetico mercado' }],
    })
    expect(t.rows()).toHaveLength(1)

    expect(await t.file('sintetico-conta', lines)).toMatchObject({ novos: 1, jaExistentes: 1 })
    expect(t.rows()).toHaveLength(2)
    expect(await t.file('sintetico-conta', lines)).toMatchObject({ novos: 0, jaExistentes: 2 })
    expect(t.rows()).toHaveLength(2)
  })

  it('arquivo primeiro, lote depois: as mesmas linhas não entram de novo', async () => {
    const t = setup()
    await t.file('sintetico-conta', lines)
    const entries = [
      t.entry('a', 'sintetico mercado', 4590),
      t.entry('b', 'sintetico posto', 1000, { date: '2026-10-02' }),
    ]
    expect(await t.lot(entries, true)).toMatchObject({ imported: 0, duplicates: 2 })
    expect(await t.lot(entries)).toMatchObject({ imported: 0, duplicates: 2 })
    expect(t.rows()).toHaveLength(2)
  })

  it('reconhece o criado à mão; cada um absorve uma linha só', async () => {
    const t = setup()
    await t.manual('sintetico mercado', 4590)
    const twice = [lines[0]!, lines[0]!]
    expect(await t.file('sintetico-conta', twice)).toMatchObject({ novos: 1, jaExistentes: 1 })
    expect(t.rows()).toHaveLength(2)
  })

  it('descrição diferente só avisa e grava', async () => {
    const t = setup()
    await t.manual('sintetico feira', 4590)
    expect(await t.file('sintetico-conta', lines, true)).toMatchObject({
      novos: 2,
      jaExistentes: 0,
      possiveisDuplicados: [{ descricao: 'sintetico mercado' }],
    })
  })

  it('entre lotes normalizados, externalId diferente continua sendo lançamento diferente', async () => {
    const t = setup()
    await t.lot([t.entry('a', 'sintetico cafe', 500)])
    expect(await t.lot([t.entry('b', 'sintetico cafe', 500)])).toMatchObject({ imported: 1 })
  })

  it('parcelas diferentes com mesma data, valor e nome não são a mesma', async () => {
    const t = setup()
    const card = { account: 'sintetico-cartao' }
    await t.lot([t.entry('p2', 'sintetico loja', 3000, { ...card, notes: 'Parcela 2/5' })])
    await t.file('sintetico-cartao', ['01/10/2026;sintetico loja Parcela 3/5;-30,00', lines[1]!])
    expect(t.rows()).toHaveLength(3)
  })
})

describe('desfazer lote de arquivo', () => {
  it('apaga o que o arquivo gravou, inclusive o estorno vinculado à fatura', async () => {
    const t = setup()
    await t.lot([t.entry('compra', 'sintetico compra', 80_000, { account: 'sintetico-cartao' })])
    await t.env.svc.syncCardStatuses(t.env.ctx, { accountId: 'card' })
    const used = async () => (await t.env.svc.getCardUsage(t.env.ctx, 'card', 500_000)).used
    const open = async () => (await t.env.svc.listStatements(t.env.ctx, 'card'))[0]!.open

    const imported = await t.file('sintetico-cartao', [
      '02/10/2026;Estorno sintetico;100,00',
      '03/10/2026;sintetico lanche;-25,00',
    ])
    expect(imported).toMatchObject({ novos: 2, loteId: expect.any(String) })
    expect(t.rows().find((txn) => txn.kind === 'ADJUSTMENT')?.statementId).toBeTruthy()
    expect(await used()).toBe(72_500)

    const undone = await t.call('desfazer_importacao', { id: imported.loteId, dryRun: false })
    expect(undone).toMatchObject({ quantidadeApagada: 2, situacao: 'UNDONE' })
    expect(await used()).toBe(80_000)
    expect(await open()).toBe(80_000)
    t.env.expectConsistent()
  })
})

describe('senha', () => {
  it('não há campo de senha; PDF protegido só manda usar a tela, sem log', async () => {
    const t = setup()
    const tool = IMPORTACAO_TOOLS.find((item) => item.name === 'importar_arquivo')!
    expect(Object.keys((tool.schema as unknown as { shape: object }).shape)).not.toContain(
      'password',
    )
    const logs = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')]
    const contentBase64 = Buffer.from('%PDF-1.7 sintetico-conteudo').toString('base64')
    const failure = await t
      .call('importar_arquivo', {
        account: 'sintetico-conta',
        contentBase64,
        password: 'sintetico-senha',
      })
      .catch((error: Error) => error.message)

    expect(failure).toBe(
      'PDF protegido por senha só pode ser importado pela tela (Mais > Importar).',
    )
    expect(vi.mocked(t.deps.importFile).mock.calls[0]![1]).not.toHaveProperty('password')
    for (const log of logs) {
      expect(log).not.toHaveBeenCalled()
      log.mockRestore()
    }
  })
})

describe('lançamento conferido', () => {
  async function reconciled() {
    const t = setup()
    const { transaction } = await t.manual('sintetico conferido', 1000)
    await t.env.ledger.updateTransaction(t.env.ctx, transaction.id, { status: 'RECONCILED' })
    const mutations = createLedgerMutations(t.env.ledger, async () => {})
    const deps = { updateTxn: mutations.update, deleteTxn: mutations.remove }
    const call = (name: string, args: unknown) =>
      findTool(name, { writeEnabled: true })!.run(
        deps as unknown as ToolDeps,
        { userId: USER },
        args,
      )
    return { t, id: transaction.id, call }
  }

  it.each([
    ['tipo', { kind: 'FEE' }],
    ['data de compensação', { postedDate: '2026-10-02' }],
    ['limpar a data de compensação', { postedDate: null }],
    ['data', { date: '2026-10-02' }],
    ['valor', { amountCents: 2000 }],
    ['situação', { status: 'CLEARED' }],
  ])('atualizar_lancamento recusa mudar %s', async (_label, patch) => {
    const { t, id, call } = await reconciled()
    const before = t.rows()[0]
    await expect(call('atualizar_lancamento', { id, ...patch })).rejects.toThrow(/conciliado/)
    expect(t.rows()[0]).toEqual(before)
  })

  it('excluir_lancamento recusa; rótulos continuam editáveis', async () => {
    const { id, call } = await reconciled()
    await expect(call('excluir_lancamento', { id })).rejects.toThrow(/conciliado/)
    await expect(call('atualizar_lancamento', { id, notes: 'sintetico nota' })).resolves.toEqual({
      ok: true,
      id,
    })
  })
})

describe('duplicado descartado nunca fica sem registro', () => {
  it('arquivo primeiro, duas compras iguais no lote: entra uma e a outra vem identificada', async () => {
    const t = setup()
    await t.file('sintetico-conta', lines)
    const saved = t.rows()[0]!.id

    const result = await t.lot([
      t.entry('a', 'sintetico mercado', 4590),
      t.entry('b', 'sintetico mercado', 4590),
    ])

    expect(result).toMatchObject({ imported: 1, duplicates: 1 })
    expect(result.duplicateEntries).toEqual([
      {
        externalId: 'a',
        date: '2026-10-01',
        amountCents: -4590,
        description: 'sintetico mercado',
        transactionId: saved,
      },
    ])
    expect(t.rows()).toHaveLength(3)
    t.env.expectConsistent()
  })
})
