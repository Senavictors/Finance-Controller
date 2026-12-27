/**
 * Os seis casos do extrato de conta no formato `Data,Valor,Identificador,Descrição`
 * (FC2-EX-20), pela tool `importar_arquivo`, sobre ledger, cartões, conciliação e trava por
 * período reais em memória. Dados fictícios.
 */
import { describe, expect, it, vi } from 'vitest'

import { day, makeCardsEnv, USER } from '@/server/modules/cards/application/test-helpers'
import { toFlexTx } from '@/server/modules/budget/domain/ledger-rows'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import { importFile } from '@/server/modules/imports/application/import-file'
import type {
  FileImportDeps,
  MergeLogEntry,
  UndoImportDeps,
} from '@/server/modules/imports/application/ports'
import { undoImportBatch } from '@/server/modules/imports/application/undo-batch'
import type { ImportEntryInput } from '@/server/modules/imports/domain/entries'
import { FileImportError } from '@/server/modules/imports/domain/file/types'
import { readImportRequest } from '@/server/modules/imports/http/file-route'
import { createReconciliationService, type LedgerTxn } from '@/server/modules/ledger'
import { InMemoryReconciliationRepository } from '@/server/modules/ledger/testing'
import {
  applyTransferSuggestion,
  listSuggestions,
  type MatchingDeps,
} from '@/server/modules/matching'
import { analyze } from '@/server/modules/reports/domain/analyze'
import { buildCategoryBreakdown } from '@/server/modules/reports/domain/by-category'
import { toReportTxn } from '@/server/modules/reports/domain/report-row'

import { findTool, type ToolDefinition, type ToolDeps } from '../registry'
import { withPeriodLock } from '../period-lock'
import { IMPORTACAO_TOOLS, type ImportacaoDeps } from './importacao'

type Result = Record<string, never>
type Line = [date: string, value: string, description: string, id?: string]

interface Batch {
  id: string
  fingerprint: string
  accountId: string | null
  status: 'PENDING' | 'PROCESSED' | 'UNDONE'
  newCount: number
  duplicateCount: number
  mergeLog: MergeLogEntry[]
}

const NAMES: Record<string, string> = {
  chk: 'sintetico-conta',
  chk2: 'sintetico-mei',
  sav: 'sintetico-poupanca',
  card: 'sintetico-cartao',
}

function setup() {
  const env = makeCardsEnv({ today: '2026-10-20' })
  const { ledger, ledgerRepo, ctx } = env
  const reconciliations = new InMemoryReconciliationRepository(ledgerRepo)
  const recon = createReconciliationService({
    repo: ledgerRepo,
    reconciliations,
    clock: env.clock,
    uuid: (() => {
      let seq = 0
      return () => `11111111-0000-4000-8000-${String(++seq).padStart(12, '0')}`
    })(),
  })
  const batches = new Map<string, Batch>()
  const rows = () => [...ledgerRepo.txns.values()]
  const accounts = Object.entries(NAMES).map(([id, name]) => ({
    id,
    name,
    isArchived: false,
    type: id === 'card' ? ('CREDIT_CARD' as const) : ('CHECKING' as const),
    issuerKey: id === 'card' ? 'nubank' : null,
  }))
  const unused = async () => {
    throw new Error('sintetico: não usado')
  }
  const conciliation: MatchingDeps = {
    ledger,
    cards: env.deps,
    listStatements: (userId, accountId) => env.svc.listStatements({ userId }, accountId),
    hasDependents: async () => false,
  }
  const deps: FileImportDeps = {
    ledger,
    conciliation,
    createRefund: (userId, input) => env.svc.createImportedRefund({ userId }, input),
    reconciledUntil: (userId, accountIds) =>
      ledger.getReconciledUntilByAccount({ userId }, accountIds),
    accounts: { list: async () => accounts, create: unused },
    categories: { list: async () => [], create: unused },
    batches: {
      findByFingerprint: async (_userId, fingerprint) =>
        [...batches.values()].find((batch) => batch.fingerprint === fingerprint) ?? null,
      async create(_userId, input) {
        const id = `sintetico-lote-${batches.size + 1}`
        const record: Batch = {
          id,
          fingerprint: input.fingerprint,
          accountId: input.accountId ?? null,
          status: 'PENDING',
          newCount: 0,
          duplicateCount: 0,
          mergeLog: [],
        }
        batches.set(id, record)
        return { ...record }
      },
      async finish(_userId, id, status, counts) {
        const batch = batches.get(id)!
        Object.assign(batch, { status, newCount: counts.newCount })
        if (counts.mergeLog) batch.mergeLog = counts.mergeLog
      },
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
    ledger,
    refreshCard: async (userId, cardAccountId) => {
      await env.svc.listStatements({ userId }, cardAccountId)
    },
    history: {
      listRecent: async () => [],
      findBatch: async (_userId, id) => ({
        id,
        status: batches.get(id)!.status as 'PROCESSED',
        createdAt: new Date(0),
        mergeLog: batches.get(id)!.mergeLog,
      }),
      listTransactions: async (_userId, batchId) =>
        rows()
          .filter((txn) => txn.importBatchId === batchId)
          .map((txn) => ({
            ...txn,
            hasDependents: false,
            refundIds: rows()
              .filter((other) => other.refundOfId === txn.id)
              .map((other) => other.id),
          })),
      markUndone: async (_userId, id) => {
        batches.get(id)!.status = 'UNDONE'
      },
    },
  }
  const toolDeps: ImportacaoDeps = {
    listAccounts: async () => accounts,
    importFile: vi.fn((userId, input) => importFile(deps, { userId }, input)),
    listBatches: async () => [],
    undoBatch: (userId, input) => undoImportBatch(undoDeps, userId, input),
    listCsvMappings: async () => [],
    removeCsvMapping: async () => true,
    ownerIdentifiers: async () => ({ names: [], cnpjs: [] }),
  }
  const run = (name: string, args: unknown) =>
    withPeriodLock(
      IMPORTACAO_TOOLS.find((tool) => tool.name === name) as unknown as ToolDefinition,
    ).run(toolDeps as unknown as ToolDeps, { userId: USER }, args) as Promise<Result>

  const csv = (lines: Line[]) =>
    [
      'Data,Valor,Identificador,Descrição',
      ...lines.map(
        ([date, value, description, id], index) =>
          `${date},${value},${id ?? `sintetico-${index}-${date}-${value}`},${description}`,
      ),
    ].join('\n')
  const file = (lines: Line[], extra: object = {}, account = 'sintetico-conta') =>
    run('importar_arquivo', {
      account,
      contentBase64: Buffer.from(`${csv(lines)}\n`).toString('base64'),
      dryRun: false,
      ...extra,
    })
  const preview = (lines: Line[], extra: object = {}, account?: string) =>
    file(lines, { ...extra, dryRun: true }, account)
  const undo = (result: Result) => run('desfazer_importacao', { id: result.loteId, dryRun: false })

  const lotTool = (args: unknown) =>
    findTool('importar_lancamentos', { writeEnabled: true })!.run(
      {
        importEntries: (userId: string, input: Parameters<typeof importEntries>[2]) =>
          importEntries(deps, { userId }, input),
      } as unknown as ToolDeps,
      { userId: USER },
      args,
    ) as Promise<Result>

  const manual = (
    description: string,
    amount: number,
    patch: { date?: string; accountId?: string; kind?: 'EXPENSE' | 'INCOME' } = {},
  ) =>
    ledger.createTransaction(ctx, {
      accountId: patch.accountId ?? 'chk',
      kind: patch.kind ?? 'EXPENSE',
      amount,
      date: day(patch.date ?? '2026-10-01'),
      description,
    })
  const purchase = (amount = 80_000) =>
    ledger.createTransaction(ctx, {
      accountId: 'card',
      kind: 'EXPENSE',
      amount,
      date: day('2026-09-01'),
      description: 'sintetico compra no cartao',
      statementKey: '2026-09',
    })
  const conferir = (accountId: string, date: string) =>
    recon.reconcileAccount(ctx, {
      accountId,
      asOfDate: day(date),
      bankBalance: ledgerRepo
        .txnsOf(accountId)
        .filter((txn) => txn.date <= day(date))
        .reduce((sum, txn) => sum + txn.amount, 0),
      createAdjustment: true,
    })
  const of = (accountId: string) => rows().filter((txn) => txn.accountId === accountId)
  const total = (accountId: string) => of(accountId).reduce((sum, txn) => sum + txn.amount, 0)
  const statement = async () => (await env.svc.listStatements(ctx, 'card'))[0]!

  return {
    env,
    deps,
    conciliation,
    run,
    file,
    preview,
    undo,
    lotTool,
    manual,
    purchase,
    conferir,
    rows,
    of,
    total,
    statement,
  }
}

const rewritten: Line = ['01/10/2026', '-45.90', 'sintetico compra no debito - LOJA X']

describe('caso 1: possível duplicado não grava sem confirmação', () => {
  it('lista na prévia e na gravação, grava só o confirmado e não repete', async () => {
    const t = setup()
    const existing = await t.manual('sintetico feira', 4590)
    const listed = {
      novos: 0,
      foraPorPossivelDuplicado: 1,
      possiveisDuplicados: [
        {
          identificador: expect.any(String),
          data: '2026-10-01',
          valor: -45.9,
          descricao: 'sintetico compra no debito - LOJA X',
          lancamentoId: existing.transaction.id,
          descricaoExistente: 'sintetico feira',
          motivo: 'mesmo valor no dia',
          confirmado: false,
        },
      ],
    }
    const preview = await t.preview([rewritten])
    expect(preview).toMatchObject(listed)
    const written = await t.file([rewritten])
    expect(written).toMatchObject({ ...listed, loteId: null })
    expect(t.rows()).toHaveLength(1)

    const id = (preview.possiveisDuplicados as unknown as Array<{ identificador: string }>)[0]!
      .identificador
    const confirm = { confirmarPossiveisDuplicados: [id] }
    expect(await t.preview([rewritten], confirm)).toMatchObject({ novos: 1 })
    const done = await t.file([rewritten], confirm)
    expect(done).toMatchObject({ novos: 1, foraPorPossivelDuplicado: 0 })
    expect(t.rows()).toHaveLength(2)

    expect(await t.file([rewritten], confirm)).toMatchObject({ novos: 0, jaExistentes: 1 })
    expect(await t.file([rewritten])).toMatchObject({ novos: 0, jaExistentes: 1 })
    expect(t.rows()).toHaveLength(2)

    await t.undo(done)
    expect(t.rows().map((txn) => txn.description)).toEqual(['sintetico feira'])
  })

  it('forcarDuplicados também confirma', async () => {
    const t = setup()
    await t.manual('sintetico feira', 4590)
    const preview = await t.preview([rewritten])
    const [{ identificador }] = preview.possiveisDuplicados as unknown as [
      { identificador: string },
    ]
    expect(await t.file([rewritten], { forcarDuplicados: [identificador] })).toMatchObject({
      novos: 1,
    })
  })

  it('a tela (multipart) segue a mesma regra', async () => {
    const t = setup()
    await t.manual('sintetico feira', 4590)
    const post = async (fields: Record<string, string>) => {
      const form = new FormData()
      const content = `Data,Valor,Identificador,Descrição\n${rewritten[0]},${rewritten[1]},sintetico-x,${rewritten[2]}\n`
      form.append('file', new Blob([content]))
      form.append('accountId', 'chk')
      for (const [name, value] of Object.entries(fields)) form.append(name, value)
      const request = new Request('http://localhost/api/imports', { method: 'POST', body: form })
      return importFile(t.deps, { userId: USER }, await readImportRequest(request))
    }
    const preview = await post({ dryRun: 'true' })
    expect(preview).toMatchObject({ counts: { new: 0 }, skippedByPossibleDuplicate: 1 })
    expect(await post({})).toMatchObject({ counts: { new: 0 }, batchId: null })
    const marked = JSON.stringify([preview.possibleDuplicates[0]!.externalId])
    expect(await post({ forceDuplicates: marked })).toMatchObject({ counts: { new: 1 } })
    expect(await post({ forceDuplicates: marked })).toMatchObject({ counts: { new: 0 } })
    expect(t.rows()).toHaveLength(2)
  })

  it('importar_lancamentos segue a mesma regra contra o que foi criado à mão', async () => {
    const t = setup()
    await t.manual('sintetico feira', 4590)
    const entry: ImportEntryInput = {
      externalId: 'sintetico-a',
      date: '2026-10-01',
      amountCents: 4590,
      kind: 'expense',
      account: 'sintetico-conta',
      description: 'sintetico loja',
    }
    const args = { source: 'sintetico-lote', entries: [entry] }
    for (const dryRun of [true, false]) {
      expect(await t.lotTool({ ...args, dryRun })).toMatchObject({
        imported: 0,
        foraPorPossivelDuplicado: 1,
        possiveisDuplicados: [{ identificador: 'sintetico-a', confirmado: false }],
      })
    }
    expect(t.rows()).toHaveLength(1)
    const confirmed = { ...args, confirmarPossiveisDuplicados: ['sintetico-a'] }
    expect(await t.lotTool(confirmed)).toMatchObject({ imported: 1 })
    expect(await t.lotTool(confirmed)).toMatchObject({ imported: 0, duplicates: 1 })
    expect(t.rows()).toHaveLength(2)
  })
})

const pix100: Line = ['01/10/2026', '-100.00', 'Transferência enviada pelo Pix - sintetico pessoa']

describe('caso 2: valor dividido no mesmo dia', () => {
  it('avisa a soma e não grava sem confirmação', async () => {
    const t = setup()
    await t.manual('sintetico parte um', 4500)
    await t.manual('sintetico parte dois', 5500)
    const expected = {
      novos: 0,
      possiveisDuplicados: [
        {
          motivo: 'soma de 2 lançamentos do dia',
          lancamentosExistentes: [
            { descricao: 'sintetico parte dois', valor: -55 },
            { descricao: 'sintetico parte um', valor: -45 },
          ],
        },
      ],
    }
    expect(await t.preview([pix100])).toMatchObject(expected)
    expect(await t.file([pix100])).toMatchObject(expected)
    expect(await t.file([pix100])).toMatchObject(expected)
    expect(t.total('chk')).toBe(-10_000)

    const [{ identificador }] = (await t.preview([pix100])).possiveisDuplicados as unknown as [
      { identificador: string },
    ]
    const confirm = { confirmarPossiveisDuplicados: [identificador] }
    const done = await t.file([pix100], confirm)
    expect(t.total('chk')).toBe(-20_000)
    await t.file([pix100], confirm)
    expect(t.total('chk')).toBe(-20_000)
    await t.undo(done)
    expect(t.total('chk')).toBe(-10_000)
  })
})

const received: Line = [
  '02/10/2026',
  '500.00',
  'Transferência recebida pelo Pix - SINTETICO EMPRESA MEI',
]
const sent: Line = ['02/10/2026', '-500.00', 'Transferência enviada pelo Pix - sintetico titular']
const kinds = (t: ReturnType<typeof setup>) => t.rows().map((txn) => txn.kind)

describe('caso 3: transferência entre contas próprias', () => {
  it('lado único grava como hoje e avisa; o segundo lado converte os dois', async () => {
    const t = setup()
    for (const dryRun of [true, false]) {
      expect(await t.file([sent], { dryRun }, 'sintetico-mei')).toMatchObject({
        novos: 1,
        transferenciasReconhecidas: [],
        transferenciasSemPar: [{ valor: -500, conta: 'sintetico-mei' }],
      })
    }

    const expected = {
      novos: 1,
      transferenciasReconhecidas: [
        {
          de: 'sintetico-mei',
          para: 'sintetico-conta',
          valor: 500,
          dataSaida: '2026-10-02',
          dataEntrada: '2026-10-02',
        },
      ],
      transferenciasSemPar: [],
    }
    expect(await t.preview([received])).toMatchObject(expected)
    expect(kinds(t)).toEqual(['EXPENSE'])

    const done = await t.file([received])
    expect(done).toMatchObject(expected)
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
    expect([t.total('chk'), t.total('chk2')]).toEqual([50_000, -50_000])

    expect(await t.file([received])).toMatchObject({ novos: 0, jaExistentes: 1 })
    expect(await t.file([sent], {}, 'sintetico-mei')).toMatchObject({ novos: 0, jaExistentes: 1 })
    expect(t.rows()).toHaveLength(2)

    const before = t.of('chk2')[0]!.id
    const undone = await t.undo(done)
    expect(undone).toMatchObject({
      quantidadeApagada: 1,
      voltaramAoQueEram: [{ valor: -500, data: '2026-10-02' }],
    })
    expect(t.of('chk')).toEqual([])
    expect(t.of('chk2')).toHaveLength(1)
    expect(t.of('chk2')[0]).toMatchObject({ kind: 'EXPENSE', transferId: null, amount: -50_000 })
    expect(t.of('chk2')[0]!.id).not.toBe(before)
    // Voltou com a chave de importação: reenviar o arquivo dele continua não duplicando.
    expect(await t.file([sent], {}, 'sintetico-mei')).toMatchObject({ novos: 0, jaExistentes: 1 })
  })

  it('par ambíguo não converte e vira sugestão', async () => {
    const t = setup()
    const pix = { date: '2026-10-02' }
    await t.manual('sintetico pix um', 50_000, { ...pix, accountId: 'chk2' })
    await t.manual('sintetico pix dois', 50_000, { ...pix, accountId: 'sav' })
    for (const dryRun of [true, false]) {
      const result = await t.file([received], { dryRun })
      expect(result).toMatchObject({ novos: 1, transferenciasReconhecidas: [] })
      expect(result.transferenciasPossiveis).toHaveLength(2)
    }
    expect(kinds(t)).toEqual(['EXPENSE', 'EXPENSE', 'INCOME'])
    const sugestoes = await listSuggestions(t.conciliation, USER, {
      from: day('2026-10-01'),
      to: day('2026-10-05'),
    })
    const [first] = sugestoes.transfers
    await applyTransferSuggestion(t.conciliation, USER, {
      outgoingId: first!.outgoing.id,
      incomingId: first!.incoming.id,
    })
  })

  it('outro lado conciliado não é convertido', async () => {
    const t = setup()
    const out = await t.manual('sintetico pix', 50_000, { date: '2026-10-02', accountId: 'chk2' })
    await t.env.ledger.updateTransaction(t.env.ctx, out.transaction.id, { status: 'RECONCILED' })
    expect(await t.file([received])).toMatchObject({
      novos: 1,
      transferenciasReconhecidas: [],
      transferenciasPossiveis: [{ motivo: 'o outro lado está conciliado' }],
    })
  })

  it('compra qualquer de mesmo valor em outra conta não vira transferência', async () => {
    const t = setup()
    await t.manual('sintetico mercado', 50_000, { date: '2026-10-02', accountId: 'chk2' })
    expect(await t.file([received])).toMatchObject({
      transferenciasReconhecidas: [],
      transferenciasPossiveis: [{ motivo: 'só um dos lados fala em transferência' }],
    })
    expect(kinds(t)).toEqual(['EXPENSE', 'INCOME'])
  })

  it('importar_lancamentos também reconhece o par', async () => {
    const t = setup()
    await t.file([sent], {}, 'sintetico-mei')
    const result = await t.lotTool({
      source: 'sintetico-lote',
      entries: [
        {
          externalId: 'sintetico-b',
          date: '2026-10-02',
          amountCents: 50_000,
          kind: 'income',
          account: 'sintetico-conta',
          description: received[2],
        },
      ],
    })
    expect(result).toMatchObject({ imported: 1, transferenciasReconhecidas: [{ valor: 500 }] })
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
  })
})

const bill: Line = ['01/10/2026', '-800.00', 'Pagamento de fatura']
const bankPix: Line = [
  '01/10/2026',
  '-800.00',
  'Transferência enviada pelo Pix - NU PAGAMENTOS S.A.',
]

describe('caso 4: pagamento de fatura', () => {
  it.each([
    ['a linha "Pagamento de fatura"', bill],
    ['o Pix para o emissor do cartão', bankPix],
  ])('%s vira pagamento de verdade', async (_label, line) => {
    const t = setup()
    await t.purchase()
    const expected = {
      novos: 1,
      ignorados: 0,
      pagamentosDeFaturaReconhecidos: [
        { valor: -800, cartao: expect.any(String), fatura: '2026-09' },
      ],
      pagamentosDeFaturaPendentes: [],
    }
    expect(await t.preview([line])).toMatchObject(expected)
    expect(t.total('chk')).toBe(0)

    const done = await t.file([line])
    expect(done).toMatchObject(expected)
    expect(t.of('chk')).toMatchObject([{ kind: 'CARD_PAYMENT', amount: -80_000 }])
    expect(await t.statement()).toMatchObject({ open: 0 })

    expect(await t.file([line])).toMatchObject({ novos: 0, jaExistentes: 1 })
    expect(t.of('chk')).toHaveLength(1)

    await t.undo(done)
    expect(t.of('chk')).toEqual([])
    expect(await t.statement()).toMatchObject({ open: 80_000 })
  })

  it('sem fatura que caiba fica pendente, detalhado, e nunca vira gasto', async () => {
    const t = setup()
    await t.purchase(50_000)
    for (const dryRun of [true, false]) {
      expect(await t.file([bill, bankPix], { dryRun })).toMatchObject({
        novos: 0,
        ignorados: 2,
        pagamentosDeFaturaReconhecidos: [],
        pagamentosDeFaturaPendentes: [
          {
            data: '2026-10-01',
            valor: -800,
            descricao: expect.stringContaining('NU PAGAMENTOS'),
            motivo: 'nenhuma fatura fechada em que o valor caiba',
            cartoesCandidatos: [{ faturas: [{ fatura: '2026-09', emAberto: 500 }] }],
          },
          { descricao: 'Pagamento de fatura' },
        ],
        linhasDeixadasDeFora: [
          { motivo: 'pagamento de fatura pendente' },
          { motivo: 'pagamento de fatura pendente' },
        ],
      })
    }
    expect(t.of('chk')).toEqual([])
  })

  it('depois de pagar_fatura o reenvio reconhece o pagamento', async () => {
    const t = setup()
    await t.purchase()
    await t.env.svc.payStatement(t.env.ctx, {
      statementId: (await t.statement()).id,
      sourceAccountId: 'chk',
      amount: 80_000,
      date: day('2026-10-01'),
    })
    expect(await t.file([bill])).toMatchObject({
      novos: 0,
      jaExistentes: 1,
      pagamentosDeFaturaPendentes: [],
    })
    // O pagamento já foi consumido pela primeira linha: a outra não é certeza.
    expect(await t.file([bankPix])).toMatchObject({
      novos: 0,
      jaExistentes: 0,
      foraPorPossivelDuplicado: 1,
      pagamentosDeFaturaPendentes: [],
    })
    expect(t.of('chk')).toHaveLength(1)
  })
})

const bought: Line = ['01/10/2026', '-60.00', 'Compra no débito - SINTETICO LOJA']
const reversed: Line = ['01/10/2026', '60.00', 'Estorno - Compra no débito - SINTETICO LOJA']

/** Os mesmos mapeadores dos leitores Prisma de relatório e orçamento. */
function views(txns: readonly LedgerTxn[]) {
  const category = {
    id: 'sintetico-categoria',
    key: 'sintetico',
    name: 'sintetico categoria',
    icon: null,
    colorKey: null,
    nature: null,
    parent: null,
  }
  const categoryOf = (id: string | null) => (id ? category : null)
  const report = txns.map((txn) => {
    const original = txns.find((other) => other.id === txn.refundOfId)
    return toReportTxn({
      ...txn,
      account: { id: txn.accountId, name: NAMES[txn.accountId]!, type: 'CHECKING' },
      category: categoryOf(txn.categoryId),
      refundOf: original
        ? {
            excludeFromBudget: original.excludeFromBudget,
            category: categoryOf(original.categoryId),
          }
        : null,
    })
  })
  const flex = txns.map((txn) =>
    toFlexTx({
      ...txn,
      date: txn.date.toISOString().slice(0, 10),
      status: 'CLEARED',
      refundOf: txns.find((other) => other.id === txn.refundOfId) ?? null,
      accountType: 'CHECKING',
    }),
  )
  const october = { from: '2026-10-01', to: '2026-10-31' }
  const september = { from: '2026-09-01', to: '2026-09-30' }
  const analysis = analyze(report, october)
  const breakdown = buildCategoryBreakdown(report, october, september)
  return {
    flex: flex
      .filter((row) => row.kind === 'EXPENSE' && !row.excludeFromBudget)
      .reduce((sum, row) => sum + row.amountCents, 0),
    flexPorCategoria: flex
      .filter((row) => row.categoryId === category.id)
      .reduce((sum, row) => sum + row.amountCents, 0),
    porCategoria: breakdown.lines.map((line) => [line.name, line.total]),
    analiseTotal: analysis.totals.expense,
    analiseCategorias: analysis.byCategory.filter((slice) => slice.total !== 0),
    mes: analysis.byMonth[0]!.expense,
  }
}

describe('caso 5: compra e estorno se anulam', () => {
  it('vincula o estorno à compra e anula em todos os relatórios', async () => {
    const t = setup()
    const expected = {
      novos: 2,
      estornosVinculados: [{ valor: 60, compra: { data: '2026-10-01' } }],
    }
    expect(await t.preview([bought, reversed])).toMatchObject(expected)
    const done = await t.file([bought, reversed])
    expect(done).toMatchObject(expected)
    const [purchase, refund] = [
      t.rows().find((txn) => txn.kind === 'EXPENSE')!,
      t.rows().find((txn) => txn.kind === 'ADJUSTMENT')!,
    ]
    expect(refund).toMatchObject({ refundOfId: purchase.id, categoryId: null })

    // Categorizada depois: o estorno acompanha.
    await t.env.ledger.updateTransaction(t.env.ctx, purchase.id, {
      categoryId: 'sintetico-categoria',
    })
    expect(views(t.rows())).toEqual({
      flex: 0,
      flexPorCategoria: 0,
      porCategoria: [],
      analiseTotal: 0,
      analiseCategorias: [],
      mes: 0,
    })

    expect(await t.file([bought, reversed])).toMatchObject({ novos: 0, jaExistentes: 2 })
    // A compra categorizada à mão fica; o estorno sai.
    expect(await t.undo(done)).toMatchObject({ quantidadeApagada: 1, quantidadeMantida: 1 })
    expect(t.rows().map((txn) => txn.kind)).toEqual(['EXPENSE'])
  })

  it('desfazer sem edição apaga a compra e o estorno', async () => {
    const t = setup()
    const done = await t.file([bought, reversed])
    expect(await t.undo(done)).toMatchObject({ quantidadeApagada: 2, quantidadeMantida: 0 })
    expect(t.rows()).toEqual([])
  })

  it('compra importada antes e estorno em outro arquivo', async () => {
    const t = setup()
    await t.file([bought])
    expect(await t.file([reversed])).toMatchObject({ estornosVinculados: [{ valor: 60 }] })
    expect(t.rows()[1]!.refundOfId).toBe(t.rows()[0]!.id)
  })

  it('duas compras iguais: sem par claro, nada é vinculado', async () => {
    const t = setup()
    const twice: Line = [bought[0], bought[1], bought[2], 'sintetico-outra']
    expect(await t.file([bought, twice, reversed])).toMatchObject({ estornosVinculados: [] })
  })
})

describe('caso 6: período conferido', () => {
  const inside: Line = ['01/10/2026', '-30.00', 'sintetico dentro']
  const outside: Line = ['10/10/2026', '-40.00', 'sintetico fora']

  it('a prévia lista, a gravação deixa de fora sem a liberação e grava com ela', async () => {
    const t = setup()
    await t.conferir('chk', '2026-10-05')
    expect(await t.preview([inside, outside])).toMatchObject({
      novos: 1,
      noPeriodoConferido: [{ descricao: 'sintetico dentro', conferidaAte: '2026-10-05' }],
      totalNoPeriodoConferido: 1,
    })
    expect(await t.file([inside, outside])).toMatchObject({
      novos: 1,
      foraPorPeriodoConferido: 1,
      noPeriodoConferido: [{ descricao: 'sintetico dentro' }],
    })
    expect(t.total('chk')).toBe(-4000)
    const released = await t.file([inside, outside], { permitirPeriodoConferido: true })
    expect(released).toMatchObject({ novos: 1, periodoConferido: expect.anything() })
    expect(t.total('chk')).toBe(-7000)
  })

  it('pagamento que creditaria cartão conferido fica pendente, salvo com a liberação', async () => {
    const t = setup()
    await t.purchase()
    await t.env.ledger.createTransaction(t.env.ctx, {
      accountId: 'chk',
      kind: 'INCOME',
      amount: 1,
      date: day('2026-09-01'),
      description: 'sintetico saldo',
    })
    await t.conferir('card', '2026-10-05')
    for (const dryRun of [true, false]) {
      expect(await t.file([bill], { dryRun })).toMatchObject({
        novos: 0,
        pagamentosDeFaturaPendentes: [{ motivo: 'o cartão tem período já conferido' }],
        noPeriodoConferido: [{ descricao: 'Pagamento de fatura' }],
        foraPorPeriodoConferido: 1,
      })
    }
    expect(t.of('chk')).toHaveLength(1)
    expect(await t.file([bill], { permitirPeriodoConferido: true })).toMatchObject({
      novos: 1,
      pagamentosDeFaturaReconhecidos: [{ fatura: '2026-09' }],
    })
  })

  it('converter o outro lado em transferência não muda saldo conferido: sem recusa', async () => {
    const t = setup()
    await t.conferir('chk2', '2026-10-05')
    // Lançado depois da conferência, com a liberação: está no período, mas não conciliado.
    await t.file([sent], { permitirPeriodoConferido: true }, 'sintetico-mei')
    const done = await t.file([received])
    expect(done).toMatchObject({
      novos: 1,
      foraPorPeriodoConferido: 0,
      transferenciasReconhecidas: [{ valor: 500 }],
    })
    expect(done).not.toHaveProperty('periodoConferido')
    expect(t.total('chk2')).toBe(-50_000)
  })

  it('outro lado conciliado pela conferência fica como possível', async () => {
    const t = setup()
    await t.file([sent], {}, 'sintetico-mei')
    await t.conferir('chk2', '2026-10-05')
    expect(await t.file([received])).toMatchObject({
      novos: 1,
      transferenciasReconhecidas: [],
      transferenciasPossiveis: [{ motivo: 'o outro lado está conciliado' }],
    })
    expect(t.of('chk2').map((txn) => txn.kind)).toContain('EXPENSE')
  })

  it('conversão que mudaria saldo conferido (data do outro lado) não é feita', async () => {
    const t = setup()
    await t.conferir('chk', '2026-10-01')
    // Entrada no dia 02 fora do conferido; a saída é do dia 01: converter a traria para dentro.
    await t.manual(received[2], 50_000, { date: '2026-10-02', kind: 'INCOME' })
    const before: Line = ['01/10/2026', '-500.00', sent[2]]
    expect(await t.file([before], {}, 'sintetico-mei')).toMatchObject({
      novos: 1,
      transferenciasReconhecidas: [],
      transferenciasPossiveis: [{ motivo: 'converter mudaria um saldo já conferido' }],
    })
  })

  it('estorno dentro do período conferido fica de fora e não é vinculado', async () => {
    const t = setup()
    await t.file([bought])
    await t.conferir('chk', '2026-10-05')
    expect(await t.file([reversed])).toMatchObject({
      novos: 0,
      estornosVinculados: [],
      foraPorPeriodoConferido: 1,
    })
  })
})
