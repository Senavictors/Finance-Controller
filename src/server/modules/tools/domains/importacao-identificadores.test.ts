/**
 * Identificadores do dono na importação (FC2-EX-21): pelas tools `importar_arquivo` e
 * `importar_lancamentos`, sobre ledger, cartões, conciliação e trava por período reais em
 * memória. Dados fictícios; o CNPJ é montado em tempo de execução.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { day, makeCardsEnv, USER } from '@/server/modules/cards/application/test-helpers'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import { importFile } from '@/server/modules/imports/application/import-file'
import type {
  FileImportDeps,
  ImportAccountType,
  MergeLogEntry,
  UndoImportDeps,
} from '@/server/modules/imports/application/ports'
import { undoImportBatch } from '@/server/modules/imports/application/undo-batch'
import { FileImportError } from '@/server/modules/imports/domain/file/types'
import { readImportRequest } from '@/server/modules/imports/http/file-route'
import { comparableBalance, createReconciliationService } from '@/server/modules/ledger'
import { InMemoryReconciliationRepository } from '@/server/modules/ledger/testing'
import type { MatchingDeps } from '@/server/modules/matching'

import { findTool, type ToolDefinition, type ToolDeps } from '../registry'
import { withPeriodLock } from '../period-lock'
import { IMPORTACAO_TOOLS, type ImportacaoDeps } from './importacao'

type Result = Record<string, never>
type Line = [date: string, value: string, description: string]

/** CNPJ fictício com dígitos verificadores válidos. */
function fakeCnpj(base: string): string {
  return [0, 1].reduce((digits) => {
    let weight = digits.length - 7
    let sum = 0
    for (const digit of digits) {
      sum += Number(digit) * weight
      weight = weight === 2 ? 9 : weight - 1
    }
    return digits + (sum % 11 < 2 ? 0 : 11 - (sum % 11))
  }, base)
}

const CNPJ = fakeCnpj('000000010001')
const punctuate = (cnpj: string) =>
  `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
const NAME = 'SINTETICO TITULAR'
const REGISTRY = { names: [NAME], cnpjs: [CNPJ] }

interface Batch {
  id: string
  fingerprint: string
  accountId: string | null
  status: 'PENDING' | 'PROCESSED' | 'UNDONE'
  newCount: number
  duplicateCount: number
  mergeLog: MergeLogEntry[]
  errorLog: unknown
}

const NAMES = {
  chk: 'sintetico-conta',
  chk2: 'sintetico-mei',
  sav: 'sintetico-inter',
  card: 'sintetico-cartao',
}
const TYPES: Record<keyof typeof NAMES, ImportAccountType> = {
  chk: 'CHECKING',
  chk2: 'BUSINESS',
  sav: 'SAVINGS',
  card: 'CREDIT_CARD',
}

function setup(
  options: {
    registry?: { names: string[]; cnpjs: string[] }
    accounts?: Array<keyof typeof NAMES>
  } = {},
) {
  const env = makeCardsEnv({ today: '2026-10-20' })
  const { ledger, ledgerRepo, ctx } = env
  const recon = createReconciliationService({
    repo: ledgerRepo,
    reconciliations: new InMemoryReconciliationRepository(ledgerRepo),
    clock: env.clock,
    uuid: (() => {
      let seq = 0
      return () => `11111111-0000-4000-8000-${String(++seq).padStart(12, '0')}`
    })(),
  })
  const batches = new Map<string, Batch>()
  const rows = () => [...ledgerRepo.txns.values()]
  const accounts = (options.accounts ?? ['chk', 'chk2', 'card']).map((id) => ({
    id: id as string,
    name: NAMES[id],
    type: TYPES[id],
    isArchived: false,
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
  const registry = options.registry ?? REGISTRY
  const deps: FileImportDeps = {
    ledger,
    conciliation,
    ownerIdentifiers: async () => registry,
    businessAccountIds: async () => [],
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
          errorLog: null,
        }
        batches.set(id, record)
        return { ...record }
      },
      async finish(_userId, id, status, counts) {
        const batch = batches.get(id)!
        Object.assign(batch, { status, newCount: counts.newCount, errorLog: counts.errorLog })
        if (counts.mergeLog) batch.mergeLog = counts.mergeLog
      },
      async appendMergeLog(_userId, id, entries) {
        batches.get(id)!.mergeLog.push(...entries)
      },
      async reopen(_userId, id) {
        Object.assign(batches.get(id)!, { status: 'PENDING', mergeLog: [] })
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
    history: {
      listRecent: async () => [],
      findBatch: async (_userId, id) => ({
        id,
        status: batches.get(id)!.status,
        createdAt: new Date(0),
        mergeLog: batches.get(id)!.mergeLog,
      }),
      listTransactions: async (_userId, batchId) =>
        rows()
          .filter((txn) => txn.importBatchId === batchId)
          .map((txn) => ({ ...txn, hasDependents: false, refundIds: [] })),
      markUndone: async (_userId, id) => {
        batches.get(id)!.status = 'UNDONE'
      },
    },
  }
  const toolDeps: ImportacaoDeps = {
    listAccounts: async () => accounts,
    importFile: (userId, input) => importFile(deps, { userId }, input),
    listBatches: async () => [],
    undoBatch: (userId, input) => undoImportBatch(undoDeps, userId, input),
    listCsvMappings: async () => [],
    removeCsvMapping: async () => true,
    ownerIdentifiers: async () => registry,
  }
  const run = (name: string, args: unknown) =>
    withPeriodLock(
      IMPORTACAO_TOOLS.find((tool) => tool.name === name) as unknown as ToolDefinition,
    ).run(toolDeps as unknown as ToolDeps, { userId: USER }, args) as Promise<Result>

  const csv = (lines: Line[]) =>
    [
      'Data,Valor,Identificador,Descrição',
      ...lines.map(
        ([date, value, description], index) => `${date},${value},sintetico-${index},${description}`,
      ),
    ].join('\n')
  const file = (lines: Line[], account = 'sintetico-conta', extra: object = {}) =>
    run('importar_arquivo', {
      account,
      contentBase64: Buffer.from(`${csv(lines)}\n`).toString('base64'),
      dryRun: false,
      ...extra,
    })
  const preview = (lines: Line[], account?: string, extra: object = {}) =>
    file(lines, account, { ...extra, dryRun: true })
  const undo = (result: Result) => run('desfazer_importacao', { id: result.loteId, dryRun: false })
  const lot = (args: unknown) =>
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
      date: day(patch.date ?? '2026-10-02'),
      description,
    })
  const of = (accountId: string) => rows().filter((txn) => txn.accountId === accountId)
  const total = (accountId: string) => of(accountId).reduce((sum, txn) => sum + txn.amount, 0)
  /** O saldo que a conferência compara, até a data. */
  const conferred = (accountId: string, until: string) => {
    const sums = { cleared: 0, pending: 0, planned: 0 }
    for (const txn of of(accountId).filter((item) => item.date <= day(until))) {
      if (txn.status === 'PENDING') sums.pending += txn.amount
      else if (txn.status === 'PLANNED') sums.planned += txn.amount
      else sums.cleared += txn.amount
    }
    return comparableBalance(accountId === 'card' ? 'CREDIT_CARD' : 'CHECKING', sums)
  }
  const conferir = (accountId: string, date: string) =>
    recon.reconcileAccount(ctx, {
      accountId,
      asOfDate: day(date),
      bankBalance: conferred(accountId, date),
      createAdjustment: true,
    })

  return {
    env,
    deps,
    undoDeps,
    batches,
    run,
    file,
    preview,
    undo,
    lot,
    manual,
    rows,
    of,
    total,
    conferred,
    conferir,
  }
}

type Env = ReturnType<typeof setup>
const kinds = (t: Env) => t.rows().map((txn) => txn.kind)
type Lists = Record<
  'transferenciasSemPar' | 'transferenciasPossiveis' | 'possiveisDuplicados',
  Array<{
    identificador: string
    oQueFazer: string
    lancamentosExistentes: Array<{ id: string }>
  }>
>

/** A criação do par falha dentro da transação. */
function failTransfers(t: Env) {
  const { ledger } = t.deps.conciliation!
  t.deps.conciliation!.ledger = {
    ...ledger,
    runInTransaction: (ctx, fn, options) =>
      ledger.runInTransaction(
        ctx,
        (uow) =>
          fn({
            ...uow,
            createTransfer: async () => {
              throw new Error('sintetico falha')
            },
          }),
        options,
      ),
  }
}

/** Saída da PJ para o dono, e a mesma entrada vista pela PF. */
const fromMei: Line = [
  '02/10/2026',
  '-500.00',
  `Transferência enviada pelo Pix - ${NAME} - •••.000.000-•• - BANCO SINTETICO`,
]
const intoPf: Line = [
  '02/10/2026',
  '500.00',
  `Transferência recebida pelo Pix - ${NAME} - ${punctuate(CNPJ)}`,
]
// Sem a instituição que não reconhecemos, para a candidata ser única.
const fromMeiClean: Line = ['02/10/2026', '-500.00', `Transferência enviada pelo Pix - ${NAME}`]

const reconhecida = {
  novos: 1,
  transferenciasReconhecidas: [
    { de: 'sintetico-mei', para: 'sintetico-conta', valor: 500, origem: 'identificador' },
  ],
  transferenciasSemPar: [],
  saldoDivergenteDoBanco: 0,
}
const jaRegistrada = {
  novos: 0,
  jaExistentes: 1,
  duplicados: [{ motivo: 'perna de transferência já registrada', podeForcar: false }],
  possiveisDuplicados: [],
  transferenciasReconhecidas: [],
}

/** Nada que venha do cadastro pode aparecer. */
function expectNoSecrets(value: unknown) {
  const text = JSON.stringify(value)
  expect(text.toUpperCase()).not.toMatch(/TITULAR\b/)
  expect(text).not.toContain(CNPJ)
  expect(text).not.toContain(punctuate(CNPJ))
}

describe('A: contraparte é o dono e a outra conta é certa, nas duas ordens', () => {
  it.each([
    ['PJ primeiro', fromMeiClean, 'sintetico-mei', intoPf, 'sintetico-conta'],
    ['PF primeiro', intoPf, 'sintetico-conta', fromMeiClean, 'sintetico-mei'],
  ])('%s', async (_label, first, firstAccount, second, secondAccount) => {
    const t = setup()
    const simulated = await t.preview([first], firstAccount)
    expect(simulated).toMatchObject(reconhecida)
    expect(t.rows()).toEqual([])
    const done = await t.file([first], firstAccount)
    expect(done).toMatchObject(reconhecida)
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
    expect([t.total('chk'), t.total('chk2')]).toEqual([50_000, -50_000])
    expectNoSecrets([simulated, done, t.rows(), [...t.batches.values()]])

    for (const dryRun of [true, false]) {
      const other = await t.file([second], secondAccount, { dryRun })
      expect(other).toMatchObject(jaRegistrada)
      expectNoSecrets(other)
    }
    expect(t.rows()).toHaveLength(2)
    // Reenvio dos dois lados.
    expect(await t.file([first], firstAccount)).toMatchObject({ novos: 0, jaExistentes: 1 })
    expect(await t.file([second], secondAccount)).toMatchObject({ novos: 0, jaExistentes: 1 })

    const undone = await t.undo(done)
    expect(undone).toMatchObject({ quantidadeApagada: 2, quantidadeMantida: 0 })
    expect(t.rows()).toEqual([])
  })

  it('uma perna só absorve uma linha; a segunda igual não some', async () => {
    const t = setup()
    await t.file([fromMeiClean], 'sintetico-mei')
    const twice: Line[] = [intoPf, intoPf]
    const expected = { novos: 1, jaExistentes: 1 }
    expect(await t.preview(twice)).toMatchObject(expected)
    expect(await t.file(twice)).toMatchObject(expected)
    expect(t.rows()).toHaveLength(4)
    expect(await t.file(twice)).toMatchObject({ novos: 0, jaExistentes: 2 })
  })

  it('perna com um dia de diferença é possível duplicado, confirmável', async () => {
    const t = setup()
    await t.file([fromMeiClean], 'sintetico-mei')
    const later: Line = ['03/10/2026', intoPf[1], intoPf[2]]
    const held = (await t.file([later])) as unknown as {
      possiveisDuplicados: Array<{ identificador: string }>
    }
    expect(held).toMatchObject({
      novos: 0,
      jaExistentes: 0,
      foraPorPossivelDuplicado: 1,
      possiveisDuplicados: [{ motivo: 'perna de transferência já registrada em data próxima' }],
      saldoDivergenteDoBanco: 500,
    })
    expect(t.rows()).toHaveLength(2)
    expect(
      await t.file([later], 'sintetico-conta', {
        confirmarPossiveisDuplicados: [held.possiveisDuplicados[0]!.identificador],
      }),
    ).toMatchObject({ novos: 1 })
    expect(t.total('chk')).toBe(100_000)
  })

  it('os dois lados já existiam como gasto e renda: converte o existente', async () => {
    const t = setup()
    await t.manual('Transferência enviada pelo Pix', 50_000, { accountId: 'chk2' })
    for (const dryRun of [true, false]) {
      expect(await t.file([intoPf], 'sintetico-conta', { dryRun })).toMatchObject(reconhecida)
    }
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
    expect(t.rows()).toHaveLength(2)
  })

  it('a outra conta tem um lançamento sem cara de transferência: fica de fora', async () => {
    const t = setup()
    await t.manual('sintetico mercado', 50_000, { accountId: 'chk2' })
    for (const dryRun of [true, false]) {
      expect(await t.file([intoPf], 'sintetico-conta', { dryRun })).toMatchObject({
        novos: 0,
        transferenciasSemPar: [
          { gravado: false, motivo: 'a outra conta já tem um lançamento de mesmo valor' },
        ],
        saldoDivergenteDoBanco: 500,
      })
    }
    expect(t.rows()).toHaveLength(1)
  })

  it('importar_lancamentos com as duas pontas no mesmo lote cria um par só', async () => {
    const t = setup({ accounts: ['chk', 'chk2', 'sav', 'card'] })
    const entry = (externalId: string, kind: 'expense' | 'income', account: string) => ({
      externalId,
      date: '2026-10-02',
      amountCents: 50_000,
      kind,
      account,
      description: `Pix ${kind === 'expense' ? 'enviado' : 'recebido'} - ${NAME}`,
    })
    const args = {
      source: 'sintetico-lote',
      entries: [
        entry('sintetico-a', 'expense', 'sintetico-mei'),
        entry('sintetico-b', 'income', 'sintetico-conta'),
      ],
    }
    for (const dryRun of [true, false]) {
      const result = await t.lot({ ...args, dryRun })
      expect(result).toMatchObject({
        imported: 2,
        transferenciasReconhecidas: [{ de: 'sintetico-mei', para: 'sintetico-conta' }],
        transferenciasSemPar: [],
      })
      expectNoSecrets(result)
    }
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
    expect(await t.lot(args)).toMatchObject({ imported: 0, duplicates: 2 })
  })
})

describe('A: fronteira do "bate com o cadastro"', () => {
  it.each([
    ['nome maior', `Pix enviado - ${NAME} DA SILVA LTDA`],
    ['pedaço do nome', 'Pix enviado - SINTETICO'],
    ['CNPJ de outro', `Pix enviado - SINTETICO OUTRO - ${punctuate(fakeCnpj('000000020001'))}`],
    ['sem cara de transferência', `Compra no débito - ${NAME}`],
  ])('%s continua gasto', async (_label, description) => {
    const t = setup()
    const line: Line = ['02/10/2026', '-500.00', description]
    for (const dryRun of [true, false]) {
      expect(await t.file([line], 'sintetico-mei', { dryRun })).toMatchObject({
        novos: 1,
        transferenciasReconhecidas: [],
      })
    }
    expect(kinds(t)).toEqual(['EXPENSE'])
  })

  it.each([
    ['CNPJ com pontuação', `Pix recebido - OUTRO NOME - ${punctuate(CNPJ)}`],
    ['CNPJ só com dígitos', `TED recebida ${CNPJ}`],
    ['caixa, acento e espaços', 'Pix recebido -   Sintético   titular '],
    ['nome com o vocabulário na frente', `PIX TRANSF ${NAME} 02/10`],
    ['mesma titularidade', `Pix recebido mesma titularidade - ${NAME}`],
  ])('%s é o dono', async (_label, description) => {
    const t = setup()
    const line: Line = ['02/10/2026', '500.00', description]
    for (const dryRun of [true, false]) {
      expect(await t.file([line], 'sintetico-conta', { dryRun })).toMatchObject(reconhecida)
    }
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
    expectNoSecrets(t.rows())
  })
})

describe('A: outra conta incerta', () => {
  const several = { accounts: ['chk', 'chk2', 'sav', 'card'] as Array<keyof typeof NAMES> }

  it('não grava, lista as candidatas e grava com a escolha do dono', async () => {
    const t = setup(several)
    const expected = {
      novos: 0,
      transferenciasReconhecidas: [],
      transferenciasSemPar: [
        {
          data: '2026-10-02',
          valor: -500,
          direcao: 'saida',
          gravado: false,
          conta: 'sintetico-mei',
          contasCandidatas: ['sintetico-conta', 'sintetico-inter'],
          motivo: 'mais de uma conta pode ser a outra ponta',
        },
      ],
      saldoDivergenteDoBanco: 500,
    }
    const simulated = await t.preview([fromMeiClean], 'sintetico-mei')
    expect(simulated).toMatchObject(expected)
    const written = await t.file([fromMeiClean], 'sintetico-mei')
    expect(written).toMatchObject({ ...expected, loteId: null })
    expect(t.rows()).toEqual([])
    expectNoSecrets([simulated, written])

    const [{ identificador }] = simulated.transferenciasSemPar as unknown as [
      { identificador: string },
    ]
    const choice = { contasDasTransferencias: [{ identificador, conta: 'sintetico-inter' }] }
    const chosen = {
      novos: 1,
      transferenciasReconhecidas: [{ para: 'sintetico-inter', origem: 'escolha' }],
      transferenciasSemPar: [],
    }
    expect(await t.preview([fromMeiClean], 'sintetico-mei', choice)).toMatchObject(chosen)
    const done = await t.file([fromMeiClean], 'sintetico-mei', choice)
    expect(done).toMatchObject(chosen)
    expect([t.total('chk2'), t.total('sav')]).toEqual([-50_000, 50_000])
    expect(await t.file([fromMeiClean], 'sintetico-mei', choice)).toMatchObject({
      novos: 0,
      jaExistentes: 1,
    })
    await t.undo(done)
    expect(t.rows()).toEqual([])
  })

  it('a instituição citada escolhe entre as candidatas', async () => {
    const t = setup(several)
    const line: Line = [fromMei[0], fromMei[1], `Pix enviado - ${NAME} - BANCO INTER S.A.`]
    expect(await t.file([line], 'sintetico-mei')).toMatchObject({
      transferenciasReconhecidas: [{ para: 'sintetico-inter' }],
    })
  })

  it('banco que nenhuma conta tem: incerto', async () => {
    const t = setup()
    expect(await t.file([fromMei], 'sintetico-mei')).toMatchObject({
      novos: 0,
      transferenciasSemPar: [{ contasCandidatas: ['sintetico-conta'], gravado: false }],
    })
  })

  it.each([
    ['cartão', 'sintetico-cartao'],
    ['a própria conta', 'sintetico-mei'],
    ['conta que não existe', 'sintetico-fantasma'],
  ])('recusa escolher %s', async (_label, conta) => {
    const t = setup(several)
    const [{ identificador }] = (await t.preview([fromMeiClean], 'sintetico-mei'))
      .transferenciasSemPar as unknown as [{ identificador: string }]
    await expect(
      t.file([fromMeiClean], 'sintetico-mei', {
        contasDasTransferencias: [{ identificador, conta }],
      }),
    ).rejects.toThrow('não seja cartão')
    expect(t.rows()).toEqual([])
  })

  it('a tela (multipart) recebe a escolha', async () => {
    const t = setup(several)
    const post = async (fields: Record<string, string>) => {
      const form = new FormData()
      const content = `Data,Valor,Identificador,Descrição\n02/10/2026,-500.00,sintetico-x,${fromMeiClean[2]}\n`
      form.append('file', new Blob([content]))
      form.append('accountId', 'chk2')
      for (const [name, value] of Object.entries(fields)) form.append(name, value)
      const request = new Request('http://localhost/api/imports', { method: 'POST', body: form })
      return importFile(t.deps, { userId: USER }, await readImportRequest(request))
    }
    const preview = await post({ dryRun: 'true' })
    expect(preview.unpairedTransfers).toMatchObject([{ written: false }])
    expectNoSecrets(preview)
    const transferAccounts = JSON.stringify([
      { externalId: preview.unpairedTransfers[0]!.externalId, account: 'chk' },
    ])
    expect(await post({ transferAccounts })).toMatchObject({ counts: { new: 1 } })
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
  })
})

describe('perna já criada e formato do PDF', () => {
  it('conta sem marca não impede reconhecer a perna quando a linha cita outro banco', async () => {
    const t = setup({ accounts: ['chk', 'chk2', 'sav', 'card'] })
    const [{ identificador }] = (await t.preview([fromMeiClean], 'sintetico-mei'))
      .transferenciasSemPar as unknown as [{ identificador: string }]
    await t.file([fromMeiClean], 'sintetico-mei', {
      contasDasTransferencias: [{ identificador, conta: 'sintetico-conta' }],
    })
    const line: Line = [intoPf[0], intoPf[1], `Pix recebido - ${NAME} - BANCO INTER S.A.`]
    for (const dryRun of [true, false]) {
      expect(await t.file([line], 'sintetico-conta', { dryRun })).toMatchObject(jaRegistrada)
    }
    expect(t.rows()).toHaveLength(2)
  })

  it('o CNPJ é comparado antes de o parser do PDF removê-lo', async () => {
    const t = setup()
    const full = `Transferência recebida pelo Pix OUTRO NOME - ${punctuate(CNPJ)}`
    t.deps.pdf.read = async () => ({
      kind: 'PDF_NUBANK_EXTRATO',
      warnings: [],
      rows: [
        {
          date: day('2026-10-02'),
          amountCents: 50_000,
          description: 'Transferência recebida pelo Pix OUTRO NOME',
          original: full,
        },
      ],
    })
    const result = await importFile(
      t.deps,
      { userId: USER },
      { bytes: new TextEncoder().encode('%PDF-sintetico'), accountId: 'chk' },
    )
    expect(result).toMatchObject({ recognizedTransfers: [{ origin: 'identificador' }] })
    expectNoSecrets([result, t.rows()])
  })
})

describe('sem cadastro', () => {
  const empty = { names: [], cnpjs: [] }

  it('mantém o comportamento anterior e sugere preencher, sem valores', async () => {
    const t = setup({ registry: empty })
    for (const dryRun of [true, false]) {
      const result = await t.file([fromMeiClean], 'sintetico-mei', { dryRun })
      expect(result).toMatchObject({
        novos: 1,
        transferenciasSemPar: [
          { gravado: true, aviso: expect.stringContaining('Meus identificadores') },
        ],
        saldoDivergenteDoBanco: 0,
      })
    }
    expect(kinds(t)).toEqual(['EXPENSE'])
  })

  it('a situação só conta os itens', async () => {
    const situation = await setup().run('situacao_dos_identificadores_do_dono', {})
    expect(situation).toEqual({
      configurado: true,
      quantidadeDeNomes: 1,
      quantidadeDeCnpjs: 1,
      instrucao: 'Preencha no app, em Mais → Meus identificadores.',
    })
    expect(
      await setup({ registry: empty }).run('situacao_dos_identificadores_do_dono', {}),
    ).toMatchObject({ configurado: false })
  })
})

describe('sigilo', () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  )
  afterEach(() => spies.forEach((spy) => spy.mockClear()))

  it('nem console, nem erro, nem amostra de planilha, nem histórico levam o cadastro', async () => {
    const t = setup()
    await t.manual(`Transferência enviada pelo Pix - ${NAME}`, 50_000, { accountId: 'chk2' })
    // Falha na marca da perna passa pelo log.
    const results = [
      await t.preview([intoPf]),
      await t.file([intoPf]),
      await t.file([fromMeiClean], 'sintetico-mei'),
      await t.run('importar_arquivo', {
        account: 'sintetico-conta',
        contentBase64: Buffer.from(`a;b\n${NAME};${punctuate(CNPJ)}\n`).toString('base64'),
      }),
    ]
    expect(results[3]).toMatchObject({ precisaDeMapeamento: true })
    expectNoSecrets(results)
    // A conversão de um lançamento antigo não leva o nome para o histórico do lote.
    expectNoSecrets([...t.batches.values()])
    expectNoSecrets(spies.flatMap((spy) => spy.mock.calls))
  })
})

describe('período conferido', () => {
  it.each([
    ['a outra conta', 'chk', 'sintetico-conta'],
    ['a conta do arquivo', 'chk2', 'sintetico-mei'],
  ])('%s: fica de fora até a liberação', async (_label, accountId, accountName) => {
    const t = setup()
    await t.conferir(accountId, '2026-10-05')
    const before = t.conferred(accountId, '2026-10-05')
    for (const dryRun of [true, false]) {
      expect(await t.file([fromMeiClean], 'sintetico-mei', { dryRun })).toMatchObject({
        novos: 0,
        foraPorPeriodoConferido: 1,
        noPeriodoConferido: [{ conta: accountName }],
        transferenciasReconhecidas: [],
      })
    }
    expect(t.conferred(accountId, '2026-10-05')).toBe(before)
    expect(t.rows().filter((txn) => txn.kind === 'TRANSFER')).toEqual([])
    expect(
      await t.file([fromMeiClean], 'sintetico-mei', { permitirPeriodoConferido: true }),
    ).toMatchObject({ novos: 1, periodoConferido: expect.anything() })
  })
})

const UNTIL = '2026-10-05'

describe('par já conferido não é alterado sozinho', () => {
  async function unchanged(t: Env, accountIds: string[], act: () => Promise<unknown>) {
    const balances = () => accountIds.map((id) => t.conferred(id, UNTIL))
    const before = balances()
    const snapshot = t.rows().map((txn) => ({ ...txn }))
    await act()
    expect(balances()).toEqual(before)
    for (const txn of snapshot) expect(t.rows()).toContainEqual(txn)
  }

  it('caso 3 com o dono identificado: lista o par e diz o que fazer', async () => {
    const t = setup()
    await t.manual('Transferência enviada pelo Pix', 50_000, { accountId: 'chk2' })
    await t.conferir('chk2', UNTIL)
    await unchanged(t, ['chk2'], async () => {
      for (const dryRun of [true, false]) {
        expect(await t.file([intoPf], 'sintetico-conta', { dryRun })).toMatchObject({
          novos: 0,
          transferenciasPossiveis: [
            {
              gravado: false,
              motivo: 'o outro lado está conciliado',
              oQueFazer: expect.stringContaining('desfazer_conferencia'),
            },
          ],
          saldoDivergenteDoBanco: 500,
        })
      }
    })
    expect(t.rows()).toHaveLength(1)
  })

  it('caso 3 sem cadastro: grava só a linha nova e lista o par', async () => {
    const t = setup({ registry: { names: [], cnpjs: [] } })
    await t.manual('Transferência enviada pelo Pix', 50_000, { accountId: 'chk2' })
    await t.conferir('chk2', UNTIL)
    await unchanged(t, ['chk2'], async () => {
      for (const dryRun of [true, false]) {
        expect(await t.file([intoPf], 'sintetico-conta', { dryRun })).toMatchObject({
          novos: 1,
          transferenciasPossiveis: [
            { gravado: true, oQueFazer: expect.stringContaining('desfazer_conferencia') },
          ],
        })
      }
    })
  })

  it('caso 4: pagamento que creditaria cartão conferido', async () => {
    const t = setup()
    await t.manual('sintetico compra', 80_000, { accountId: 'card', date: '2026-09-01' })
    await t.env.svc.listStatements(t.env.ctx, 'card')
    await t.conferir('card', UNTIL)
    await unchanged(t, ['card', 'chk'], async () => {
      for (const dryRun of [true, false]) {
        const line: Line = ['01/10/2026', '-800.00', 'Pagamento de fatura']
        expect(await t.file([line], 'sintetico-conta', { dryRun })).toMatchObject({
          novos: 0,
          pagamentosDeFaturaPendentes: [{ oQueFazer: expect.any(String) }],
        })
      }
    })
  })

  it('caso 5: estorno de compra conferida não é vinculado', async () => {
    const t = setup()
    const bought: Line = ['01/10/2026', '-60.00', 'Compra no débito - SINTETICO LOJA']
    const reversed: Line = ['06/10/2026', '60.00', 'Estorno - Compra no débito - SINTETICO LOJA']
    await t.file([bought])
    await t.conferir('chk', UNTIL)
    await unchanged(t, ['chk'], async () => {
      for (const dryRun of [true, false]) {
        expect(await t.file([reversed], 'sintetico-conta', { dryRun })).toMatchObject({
          novos: 1,
          estornosVinculados: [],
          estornosPossiveis: [
            { valor: 60, oQueFazer: expect.stringContaining('atualizar_lancamento') },
          ],
        })
      }
    })
    expect(t.rows().find((txn) => txn.kind === 'ADJUSTMENT')?.refundOfId).toBeNull()
  })
})

describe('soma do dia', () => {
  it('fica de fora por padrão também no lote, e só entra confirmada', async () => {
    const t = setup()
    await t.manual('sintetico parte um', 4500)
    await t.manual('sintetico parte dois', 5500)
    const args = {
      source: 'sintetico-lote',
      entries: [
        {
          externalId: 'sintetico-soma',
          date: '2026-10-02',
          amountCents: 10_000,
          kind: 'expense',
          account: 'sintetico-conta',
          description: 'sintetico total',
        },
      ],
    }
    for (const dryRun of [true, false]) {
      expect(await t.lot({ ...args, dryRun })).toMatchObject({
        imported: 0,
        foraPorPossivelDuplicado: 1,
        possiveisDuplicados: [{ motivo: 'soma de 2 lançamentos do dia' }],
      })
    }
    expect(t.total('chk')).toBe(-10_000)
    expect(
      await t.lot({ ...args, confirmarPossiveisDuplicados: ['sintetico-soma'] }),
    ).toMatchObject({ imported: 1 })
  })
})

describe('pagamento de fatura de fora ou já registrado', () => {
  const bill: Line = ['02/10/2026', '-800.00', 'Pagamento de fatura']

  it('pendente vem com data, valor, aviso e total divergente', async () => {
    const t = setup()
    for (const dryRun of [true, false]) {
      expect(await t.file([bill], 'sintetico-conta', { dryRun })).toMatchObject({
        pagamentosDeFaturaPendentes: [
          {
            data: '2026-10-02',
            valor: -800,
            descricao: 'Pagamento de fatura',
            cartoesCandidatos: [{ cartao: 'sintetico-cartao' }],
            instrucao: expect.stringContaining('pagar_fatura'),
            aviso: 'O saldo da conta ficará diferente do banco nesse valor até usar pagar_fatura.',
          },
        ],
        saldoDivergenteDoBanco: 800,
      })
    }
  })

  it.each([
    ['2026-10-02', { jaExistentes: 1, foraPorPossivelDuplicado: 0, saldoDivergenteDoBanco: 0 }],
    ['2026-10-01', { jaExistentes: 0, foraPorPossivelDuplicado: 1, saldoDivergenteDoBanco: 800 }],
    ['2026-10-03', { jaExistentes: 0, foraPorPossivelDuplicado: 1, saldoDivergenteDoBanco: 800 }],
  ])('pago em %s: certo só no mesmo dia', async (date, expected) => {
    const t = setup()
    await t.manual('sintetico compra', 80_000, { accountId: 'card', date: '2026-09-01' })
    const [statement] = await t.env.svc.listStatements(t.env.ctx, 'card')
    await t.env.svc.payStatement(t.env.ctx, {
      statementId: statement!.id,
      sourceAccountId: 'chk',
      amount: 80_000,
      date: day(date),
    })
    for (const dryRun of [true, false]) {
      expect(await t.file([bill], 'sintetico-conta', { dryRun })).toMatchObject({
        novos: 0,
        ...expected,
        pagamentosDeFaturaPendentes: [],
      })
    }
    expect(t.of('chk')).toHaveLength(1)
  })
})

/**
 * QA independente (FC2-EX-20 e FC2-EX-21): conservação, falha no meio e os achados corrigidos.
 */
describe('QA: conservação das linhas', () => {
  it.each([true, false])(
    'todo item de um arquivo misto é contado (simulação: %s)',
    async (dryRun) => {
      const t = setup({ accounts: ['chk', 'chk2', 'sav', 'card'] })
      await t.manual('sintetico dividido a', 4500)
      await t.manual('sintetico dividido b', 5500)
      await t.manual('sintetico antiga', 7000)
      await t.manual('sintetico igual', 800)
      const result = await t.file(
        [
          ['02/10/2026', '-10.00', 'sintetico nova'],
          ['02/10/2026', '-8.00', 'sintetico igual'],
          ['02/10/2026', '-70.00', 'sintetico reescrita'],
          ['02/10/2026', '-100.00', 'sintetico soma'],
          ['02/10/2026', '0.00', 'sintetico zero'],
          ['02/10/2026', '-123.00', 'Pagamento de fatura'],
          ['02/10/2026', '-55.00', `Transferência enviada pelo Pix - ${NAME}`],
          ['02/10/2026', '-66.00', 'Aplicação RDB'],
          ['02/10/2026', '-500.00', 'sintetico loja'],
        ],
        'sintetico-conta',
        { dryRun },
      )
      const report = result as unknown as Record<string, number> & {
        transferenciasSemPar: Array<{ gravado: boolean }>
        transferenciasPossiveis: Array<{ gravado: boolean }>
      }
      const left =
        report.jaExistentes! +
        report.foraPorPossivelDuplicado! +
        report.ignorados! +
        report.foraPorPeriodoConferido! +
        report.comErro! +
        report.transferenciasSemPar.filter((item) => !item.gravado).length +
        report.transferenciasPossiveis.filter((item) => !item.gravado).length
      expect(report.novos! + left).toBe(report.linhas)
    },
  )
})

describe('QA: falha no meio e conferência', () => {
  it('a conversão que falha não deixa o lançamento novo sozinho', async () => {
    const t = setup()
    await t.manual('Transferência enviada pelo Pix', 50_000, { accountId: 'chk2' })
    const before = t.rows().map((txn) => ({ ...txn }))
    let calls = 0
    t.deps.conciliation!.hasDependents = async () => {
      // A primeira chamada é a do planejamento; a segunda, dentro da transação.
      if (++calls > 1) throw new Error('sintetico falha')
      return false
    }
    const result = await t.file([['02/10/2026', '500.00', 'Transferência recebida pelo Pix']])
    expect(result).toMatchObject({ novos: 0, comErro: 1 })
    expect(t.rows()).toEqual(before)
  })

  it('outro lado efetivado (não conciliado) em período conferido: o saldo não muda', async () => {
    const t = setup()
    await t.manual('sintetico base', 1000, { accountId: 'chk2' })
    await t.conferir('chk2', UNTIL)
    await t.file(
      [['01/10/2026', '-500.00', 'Transferência enviada pelo Pix - SINTETICO OUTRO']],
      'sintetico-mei',
      { permitirPeriodoConferido: true },
    )
    const before = t.conferred('chk2', UNTIL)
    await t.file([['02/10/2026', '500.00', 'Transferência recebida pelo Pix - SINTETICO OUTRO']])
    expect(t.conferred('chk2', UNTIL)).toBe(before)
  })
})

describe('QA: acesso ao cadastro', () => {
  it('sem sessão a rota é recusada, mesmo com o token do conector', async () => {
    const { decide, tokenKindFor } = await import('@/server/auth/proxy-rules')
    expect(tokenKindFor('/api/owner-identifiers')).toBeNull()
    expect(
      decide({
        pathname: '/api/owner-identifiers',
        hasCookie: false,
        accept: 'application/json',
        isProduction: true,
      }),
    ).toBe('unauthorized')
  })
})

describe('QA: defeitos corrigidos', () => {
  it('pagamento parcial igual no dia seguinte, em outro arquivo, não some', async () => {
    const t = setup()
    await t.env.ledger.createTransaction(t.env.ctx, {
      accountId: 'card',
      kind: 'EXPENSE',
      amount: 80_000,
      date: day('2026-09-01'),
      description: 'sintetico compra',
      statementKey: '2026-09',
    })
    await t.file([['01/10/2026', '-300.00', 'Pagamento de fatura']])
    await t.file([['02/10/2026', '-300.00', 'Pagamento de fatura']])
    expect(t.total('chk')).toBe(-60_000)
  })

  it('perna conferida não absorve transferências de importações seguintes', async () => {
    const t = setup()
    await t.file([fromMeiClean], 'sintetico-mei')
    await t.conferir('chk', '2026-10-02')
    await t.file([['02/10/2026', '500.00', `Transferência recebida pelo Pix - ${NAME}`]])
    const next = await t.file([
      ['03/10/2026', '500.00', `Transferência recebida pelo Pix - ${NAME}`],
    ])
    expect(next).not.toMatchObject({ novos: 0, jaExistentes: 1 })
  })

  it('escolher a conta quando ela já tem o valor não conta em dobro', async () => {
    const t = setup()
    await t.manual('sintetico deposito', 50_000, { kind: 'INCOME' })
    const first = (await t.file([fromMeiClean], 'sintetico-mei')) as unknown as {
      transferenciasSemPar: Array<{ identificador: string }>
    }
    await t.file([fromMeiClean], 'sintetico-mei', {
      contasDasTransferencias: [
        { identificador: first.transferenciasSemPar[0]!.identificador, conta: 'sintetico-conta' },
      ],
    })
    expect(t.total('chk')).toBe(50_000)
  })

  it('falha ao criar o par: as duas linhas aparecem na resposta', async () => {
    const t = setup()
    failTransfers(t)
    const entry = { date: '2026-10-02', amountCents: 50_000 }
    const result = await t.lot({
      source: 'sintetico-lote-qa',
      dryRun: false,
      entries: [
        {
          ...entry,
          externalId: 'sintetico-s',
          kind: 'expense',
          account: 'sintetico-mei',
          description: `Pix enviado - ${NAME}`,
        },
        {
          ...entry,
          externalId: 'sintetico-e',
          kind: 'income',
          account: 'sintetico-conta',
          description: `Pix recebido - ${NAME}`,
        },
      ],
    })
    expect(result).toMatchObject({
      total: 2,
      imported: 0,
      duplicates: 0,
      failedEntries: [{ amountCents: -50_000 }, { amountCents: 50_000 }],
      issues: [{}, {}],
      saldoDivergenteDoBanco: 1000,
    })
    expect(JSON.stringify(result)).toContain('sintetico-e')
    expect(t.rows()).toEqual([])
  })
})

describe('outra conta já tem o valor: converter ou confirmar dois movimentos', () => {
  async function scenario() {
    const t = setup()
    await t.manual('sintetico deposito', 50_000, { kind: 'INCOME' })
    const first = (await t.preview([fromMeiClean], 'sintetico-mei')) as unknown as Lists
    const [line] = first.transferenciasSemPar
    const choose = (extra: object = {}) =>
      t.file([fromMeiClean], 'sintetico-mei', {
        contasDasTransferencias: [
          { identificador: line!.identificador, conta: 'sintetico-conta', ...extra },
        ],
      })
    return { t, line: line!, choose }
  }

  it('lista o existente e manda converter; escolher só a conta não grava', async () => {
    const { t, line, choose } = await scenario()
    expect(line.lancamentosExistentes).toMatchObject([{ conta: 'sintetico-conta', valor: 500 }])
    expect(line.oQueFazer).toContain('converterLancamentoId')
    expect(await choose()).toMatchObject({
      novos: 0,
      transferenciasSemPar: [{ gravado: false, lancamentosExistentes: [{ valor: 500 }] }],
      saldoDivergenteDoBanco: 500,
    })
    expect(t.rows()).toHaveLength(1)
  })

  it('converterLancamentoId usa o que existe e o desfazer o devolve', async () => {
    const { t, line, choose } = await scenario()
    const done = await choose({ converterLancamentoId: line.lancamentosExistentes[0]!.id })
    expect(done).toMatchObject({ novos: 1 })
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
    expect([t.total('chk'), t.total('chk2')]).toEqual([50_000, -50_000])
    await t.undo(done)
    expect(t.rows()).toMatchObject([{ kind: 'INCOME', amount: 50_000 }])
  })

  it('doisMovimentos cria a transferência e mantém o existente', async () => {
    const { t, choose } = await scenario()
    expect(await choose({ doisMovimentos: true })).toMatchObject({ novos: 1 })
    expect(t.total('chk')).toBe(100_000)
    expect(t.rows()).toHaveLength(3)
  })
})

describe('linha do dono já gravada como lançamento comum', () => {
  const description = fromMeiClean[2]

  async function scenario() {
    const t = setup()
    await t.manual(description, 50_000, { accountId: 'chk2' })
    return t
  }

  it('não é duplicado simples, e forçar não gera gasto mais transferência', async () => {
    const t = await scenario()
    for (const dryRun of [true, false]) {
      const result = (await t.file([fromMeiClean], 'sintetico-mei', { dryRun })) as unknown as Lists
      expect(result).toMatchObject({
        novos: 0,
        jaExistentes: 0,
        duplicados: [],
        transferenciasPossiveis: [
          {
            gravado: false,
            motivo: 'a linha já está gravada como lançamento comum',
            lancamentosExistentes: [{ valor: -500 }],
          },
        ],
        saldoDivergenteDoBanco: 500,
      })
      const [{ identificador, oQueFazer }] = result.transferenciasPossiveis as [
        Lists['transferenciasPossiveis'][number],
      ]
      expect(oQueFazer).toContain('converterLancamentoId')
      expect(
        await t.file([fromMeiClean], 'sintetico-mei', {
          dryRun,
          forcarDuplicados: [identificador],
          confirmarPossiveisDuplicados: [identificador],
          contasDasTransferencias: [{ identificador, conta: 'sintetico-conta' }],
        }),
      ).toMatchObject({ novos: 0 })
    }
    expect(t.rows()).toMatchObject([{ kind: 'EXPENSE' }])
  })

  it('converte o existente, o reenvio reconhece e o desfazer devolve o gasto', async () => {
    const t = await scenario()
    const listed = (await t.preview([fromMeiClean], 'sintetico-mei')) as unknown as Lists
    const [line] = listed.transferenciasPossiveis
    const choice = {
      contasDasTransferencias: [
        {
          identificador: line!.identificador,
          conta: 'sintetico-conta',
          converterLancamentoId: line!.lancamentosExistentes[0]!.id,
        },
      ],
    }
    const expected = { novos: 1, transferenciasReconhecidas: [{ para: 'sintetico-conta' }] }
    expect(await t.preview([fromMeiClean], 'sintetico-mei', choice)).toMatchObject(expected)
    const done = await t.file([fromMeiClean], 'sintetico-mei', choice)
    expect(done).toMatchObject(expected)
    expect(kinds(t)).toEqual(['TRANSFER', 'TRANSFER'])
    expect([t.total('chk'), t.total('chk2')]).toEqual([50_000, -50_000])
    expect(await t.file([fromMeiClean], 'sintetico-mei')).toMatchObject({
      novos: 0,
      jaExistentes: 1,
    })
    await t.undo(done)
    expect(t.rows()).toMatchObject([{ kind: 'EXPENSE', accountId: 'chk2', amount: -50_000 }])
  })
})

describe('sufixo societário depois do nome', () => {
  it.each(['ME', 'MEI', 'LTDA', 'EIRELI', 'S.A.'])(
    '"NOME - %s" é outra entidade',
    async (suffix) => {
      const t = setup()
      await t.file(
        [['02/10/2026', '-500.00', `Pix enviado - ${NAME} - ${suffix}`]],
        'sintetico-mei',
      )
      expect(kinds(t)).toEqual(['EXPENSE'])
    },
  )

  it('com o CNPJ cadastrado continua sendo o dono', async () => {
    const t = setup()
    const line: Line = ['02/10/2026', '500.00', `Pix recebido - ${NAME} - ME - ${punctuate(CNPJ)}`]
    expect(await t.file([line])).toMatchObject(reconhecida)
  })
})

describe('mais de 100 possíveis duplicados', () => {
  it('diz o total, pagina e confirma quem não foi listado', async () => {
    const t = setup()
    const lines: Line[] = []
    for (let i = 1; i <= 105; i += 1) {
      await t.manual(`sintetico gravado ${i}`, 1000 + i)
      lines.push(['02/10/2026', `-${((1000 + i) / 100).toFixed(2)}`, `sintetico outra ${i}`])
    }
    const first = (await t.preview(lines)) as unknown as Lists
    expect(first).toMatchObject({
      foraPorPossivelDuplicado: 105,
      totalPossiveisDuplicados: 105,
      haMaisPossiveisDuplicados: true,
    })
    expect(first.possiveisDuplicados).toHaveLength(100)
    const rest = (await t.preview(lines, 'sintetico-conta', {
      offsetPossiveisDuplicados: 100,
    })) as unknown as Lists
    expect(rest).toMatchObject({ haMaisPossiveisDuplicados: false })
    expect(rest.possiveisDuplicados).toHaveLength(5)
    expect(
      await t.file(lines, 'sintetico-conta', {
        confirmarPossiveisDuplicados: [rest.possiveisDuplicados[4]!.identificador],
      }),
    ).toMatchObject({ novos: 1 })
  })
})

describe('lote interrompido no meio', () => {
  const later = () => new Date('2027-06-01T00:00:00.000Z')

  it('o par e a conversão ficam no registro, e o desfazer os reverte', async () => {
    const t = setup()
    await t.manual('Transferência enviada pelo Pix', 70_000, { accountId: 'chk2' })
    await t.manual('sintetico compra', 80_000, { accountId: 'card', date: '2026-09-01' })
    await t.env.svc.listStatements(t.env.ctx, 'card')
    const before = t.rows().length
    t.deps.batches.finish = async () => {
      throw new Error('sintetico queda')
    }
    await expect(
      t.file([
        ['02/10/2026', '500.00', `Transferência recebida pelo Pix - ${NAME}`],
        ['02/10/2026', '700.00', 'Transferência recebida pelo Pix'],
        ['02/10/2026', '-800.00', 'Pagamento de fatura'],
      ]),
    ).rejects.toThrow('sintetico queda')
    const [batch] = [...t.batches.values()]
    expect(batch!.status).toBe('PENDING')
    expect(batch!.mergeLog.map((entry) => entry.type).sort()).toEqual([
      'CARD_PAYMENT_CREATED',
      'TRANSFER_CONVERTED',
      'TRANSFER_CREATED',
      'TRANSFER_CREATED',
    ])

    const undo = () => t.run('desfazer_importacao', { id: batch!.id, dryRun: false })
    t.undoDeps.clock = () => t.env.clock()
    t.undoDeps.history.findBatch = async () => ({
      id: batch!.id,
      status: batch!.status,
      createdAt: t.env.clock(),
      mergeLog: batch!.mergeLog,
    })
    await expect(undo()).rejects.toThrow('em andamento')
    t.undoDeps.clock = later
    expect(await undo()).toMatchObject({ situacao: 'UNDONE', quantidadeMantida: 0 })
    expect(t.rows()).toHaveLength(before)
    expect(t.rows().filter((txn) => txn.kind === 'TRANSFER')).toEqual([])
  })

  it('o reenvio fecha o lote sem perder o registro', async () => {
    const t = setup()
    const finish = t.deps.batches.finish
    t.deps.batches.finish = async () => {
      throw new Error('sintetico queda')
    }
    await expect(t.file([fromMeiClean], 'sintetico-mei')).rejects.toThrow()
    t.deps.batches.finish = finish
    expect(await t.file([fromMeiClean], 'sintetico-mei')).toMatchObject({
      novos: 0,
      aviso: expect.stringContaining('interrompida'),
    })
    const [batch] = [...t.batches.values()]
    expect(batch).toMatchObject({ status: 'PROCESSED' })
    expect(batch!.mergeLog).toHaveLength(2)
  })
})

describe('descrições das tools de importação', () => {
  it.each(['importar_arquivo', 'importar_lancamentos'])('%s cabe em 1.200', (name) => {
    const { description } = findTool(name, { writeEnabled: true })!
    expect(description.length).toBeLessThanOrEqual(1200)
    for (const word of [
      'forcarDuplicados',
      'confirmarPossiveisDuplicados',
      'contasDasTransferencias',
      'permitirPeriodoConferido',
    ]) {
      expect(description).toContain(word)
    }
  })
})

describe('pagamento existente absorve uma linha só', () => {
  it('entre importações: o carimbo impede a segunda absorção certa', async () => {
    const t = setup()
    await t.manual('sintetico compra', 80_000, { accountId: 'card', date: '2026-09-01' })
    const [statement] = await t.env.svc.listStatements(t.env.ctx, 'card')
    await t.env.svc.payStatement(t.env.ctx, {
      statementId: statement!.id,
      sourceAccountId: 'chk',
      amount: 30_000,
      date: day('2026-10-02'),
    })
    expect(await t.file([['02/10/2026', '-300.00', 'Pagamento de fatura']])).toMatchObject({
      jaExistentes: 1,
    })
    expect(await t.file([['02/10/2026', '-300.00', 'Pagamento de fatura cartao']])).toMatchObject({
      novos: 0,
      jaExistentes: 0,
      foraPorPossivelDuplicado: 1,
      saldoDivergenteDoBanco: 300,
    })
  })
})

describe('pagamento em data vizinha confirmado segue o fluxo normal', () => {
  it('fica de fora com o saldo avisado e, confirmado, paga a fatura', async () => {
    const t = setup()
    await t.manual('sintetico compra', 80_000, { accountId: 'card', date: '2026-09-01' })
    const [statement] = await t.env.svc.listStatements(t.env.ctx, 'card')
    await t.env.svc.payStatement(t.env.ctx, {
      statementId: statement!.id,
      sourceAccountId: 'chk',
      amount: 30_000,
      date: day('2026-10-01'),
    })
    const line: Line[] = [['02/10/2026', '-300.00', 'Pagamento de fatura']]
    const held = (await t.file(line)) as unknown as Lists
    expect(held).toMatchObject({
      novos: 0,
      possiveisDuplicados: [{ motivo: 'pagamento de fatura já registrado em data próxima' }],
      saldoDivergenteDoBanco: 300,
    })
    expect(
      await t.file(line, 'sintetico-conta', {
        confirmarPossiveisDuplicados: [held.possiveisDuplicados[0]!.identificador],
      }),
    ).toMatchObject({
      novos: 1,
      pagamentosDeFaturaReconhecidos: [{ valor: -300 }],
      saldoDivergenteDoBanco: 0,
    })
    expect(t.total('chk')).toBe(-60_000)
  })
})

describe('linha já gravada, pelo lote', () => {
  it('importar_lancamentos também lista como transferência possível, mesmo forçando', async () => {
    const t = setup()
    await t.manual(`Pix enviado - ${NAME}`, 50_000, { accountId: 'chk2' })
    const args = {
      source: 'sintetico-lote-gravado',
      entries: [
        {
          externalId: 'sintetico-a',
          date: '2026-10-02',
          amountCents: 50_000,
          kind: 'expense',
          account: 'sintetico-mei',
          description: `Pix enviado - ${NAME}`,
        },
      ],
    }
    for (const dryRun of [true, false]) {
      expect(await t.lot({ ...args, dryRun, forcarDuplicados: ['sintetico-a'] })).toMatchObject({
        imported: 0,
        transferenciasPossiveis: [{ gravado: false }],
        saldoDivergenteDoBanco: 500,
      })
    }
    expect(kinds(t)).toEqual(['EXPENSE'])
  })
})
