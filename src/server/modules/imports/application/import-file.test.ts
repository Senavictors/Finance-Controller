import fs from 'node:fs'
import fsPromises from 'node:fs/promises'

import { describe, expect, it, vi } from 'vitest'

import { LedgerError } from '@/server/modules/ledger'

import { readFixture } from '../../../../../tests/helpers/fixtures'
import { FileImportError, MAX_IMPORT_FILE_BYTES, type ParseResult } from '../domain/file/types'
import { importFile } from './import-file'
import type {
  FileImportDeps,
  ImportAccountRef,
  ImportBatchRecord,
  ImportCategoryRef,
} from './ports'

type Created = Parameters<FileImportDeps['ledger']['createTransaction']>[1]
type BatchInput = Parameters<FileImportDeps['batches']['create']>[1]

const bytesOf = (text: string) => new TextEncoder().encode(text)
const OFX = () => bytesOf(readFixture('ofx/sintetico-conta-corrente.ofx'))
const CSV = () => bytesOf(readFixture('csv/sintetico-extrato.csv'))
const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

function setup(pdf?: ParseResult) {
  const accounts: ImportAccountRef[] = [
    { id: 'acc1', name: 'Conta Teste', isArchived: false, type: 'CHECKING' },
    { id: 'card1', name: 'Cartão Teste', isArchived: false, type: 'CREDIT_CARD' },
    { id: 'old1', name: 'Conta Antiga', isArchived: true, type: 'CHECKING' },
  ]
  const categories: ImportCategoryRef[] = [
    { id: 'cat-juros', key: 'juros', name: 'Juros e encargos', type: 'EXPENSE', parentId: null },
  ]
  const created: Created[] = []
  const batchInputs: BatchInput[] = []
  const batches = new Map<string, ImportBatchRecord>()
  const pdfCalls: Array<{ password?: string; kind?: string }> = []

  const deps: FileImportDeps = {
    createRefund: (userId, input) => deps.ledger.createTransaction({ userId }, input),
    ledger: {
      async createTransaction(_ctx, input) {
        if (created.some((txn) => txn.importHash === input.importHash)) {
          throw new LedgerError('LEDGER_DUPLICATE_KEY', 'duplicado')
        }
        created.push(input)
        return {} as never
      },
    },
    accounts: {
      list: async () => accounts,
      create: async () => {
        throw new Error('a importação de arquivo não cria conta')
      },
    },
    categories: {
      list: async () => categories,
      create: async () => {
        throw new Error('a importação de arquivo não cria categoria')
      },
    },
    batches: {
      findByFingerprint: async (_userId, fingerprint) => batches.get(fingerprint) ?? null,
      async create(_userId, input) {
        batchInputs.push(input)
        const record: ImportBatchRecord = {
          id: `batch-${batches.size + 1}`,
          status: 'PENDING',
          newCount: 0,
          duplicateCount: 0,
        }
        batches.set(input.fingerprint, record)
        return record
      },
      finish: async () => {},
      listEntries: async () => [],
      existingHashes: async (_userId, hashes) =>
        new Set(hashes.filter((hash) => created.some((txn) => txn.importHash === hash))),
      listRecent: async () => [],
    },
    pdf: {
      async read(_bytes, options) {
        pdfCalls.push(options)
        if (!pdf) throw new FileImportError('PDF_LAYOUT_UNRECOGNIZED', 'layout')
        return pdf
      },
    },
  }
  return { deps, created, batchInputs, pdfCalls }
}

const ctx = { userId: 'user-1' }
const PDF_BYTES = bytesOf('%PDF-1.7 sintetico')

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof FileImportError) return error.code
    throw error
  }
  return 'sem erro'
}

describe('importFile', () => {
  it('prévia (dryRun) conta sem gravar lançamento nem lote', async () => {
    const { deps, created, batchInputs } = setup()
    const result = await importFile(deps, ctx, { bytes: OFX(), accountId: 'acc1', dryRun: true })

    expect(result.dryRun).toBe(true)
    expect(result.kind).toBe('OFX')
    expect(result.batchId).toBeNull()
    expect(result.counts.total).toBe(12)
    expect(result.counts.new + result.counts.ignored).toBe(12)
    expect(result.counts.duplicate).toBe(0)
    expect(result.counts.uncategorized).toBe(result.counts.new)
    expect(result.period).toEqual({ from: expect.any(String), to: expect.any(String) })
    expect(created).toHaveLength(0)
    expect(batchInputs).toHaveLength(0)
  })

  it('grava pelo ledger, com lote do tipo e da conta, e reenviar não duplica', async () => {
    const { deps, created, batchInputs } = setup()
    const first = await importFile(deps, ctx, { bytes: OFX(), accountId: 'acc1' })

    expect(first.batchId).toBe('batch-1')
    expect(created).toHaveLength(first.counts.new)
    expect(first.counts.new).toBeGreaterThan(0)
    expect(batchInputs[0]).toMatchObject({ kind: 'OFX', accountId: 'acc1', label: 'Extrato OFX' })
    for (const txn of created) {
      expect(txn).toMatchObject({ accountId: 'acc1', source: 'IMPORT', review: 'NEEDS_REVIEW' })
      expect(txn.importHash).toMatch(/^[0-9a-f]{64}$/)
      expect(txn.amount).toBeGreaterThan(0)
    }

    const again = await importFile(deps, ctx, { bytes: OFX(), accountId: 'acc1', dryRun: true })
    expect(again.counts.new).toBe(0)
    expect(again.counts.duplicate).toBe(first.counts.new)

    const committedAgain = await importFile(deps, ctx, { bytes: OFX(), accountId: 'acc1' })
    expect(committedAgain.counts.new).toBe(0)
    expect(created).toHaveLength(first.counts.new)
  })

  it('o mesmo arquivo em outra conta não é duplicata (a conta entra na chave)', async () => {
    const { deps } = setup()
    const first = await importFile(deps, ctx, { bytes: CSV(), accountId: 'acc1' })
    const other = await importFile(deps, ctx, { bytes: CSV(), accountId: 'card1', dryRun: true })
    expect(other.counts.new).toBe(first.counts.new)
    expect(other.counts.duplicate).toBe(0)
  })

  it('CSV com cabeçalho conhecido entra sem pedir mapeamento', async () => {
    const { deps, created } = setup()
    const result = await importFile(deps, ctx, { bytes: CSV(), accountId: 'acc1' })
    expect(result.kind).toBe('CSV')
    expect(result.counts).toMatchObject({ total: 10, new: 10, duplicate: 0, error: 0 })
    // O crédito e o estorno: só o primeiro é renda; o estorno abate o gasto.
    expect(created.filter((txn) => txn.kind === 'INCOME')).toHaveLength(1)
    expect(created.filter((txn) => txn.kind === 'ADJUSTMENT')).toHaveLength(1)
    expect(created.find((txn) => txn.amount === 123456)?.kind).toBe('EXPENSE')
  })

  it('CSV sem colunas reconhecíveis pede mapeamento com amostra, e aceita o mapeamento enviado', async () => {
    const { deps } = setup()
    const bytes = bytesOf('01/10/2026;MERCADO EXEMPLO;-45,90\n02/10/2026;POSTO MODELO;-120,00\n')
    const error = await importFile(deps, ctx, { bytes, accountId: 'acc1', dryRun: true }).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(FileImportError)
    expect((error as FileImportError).code).toBe('MAPPING_REQUIRED')
    expect((error as FileImportError).details).toMatchObject({ delimiter: ';' })
    expect((error as FileImportError).details?.sampleRows).toHaveLength(2)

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
    const result = await importFile(deps, ctx, { bytes, accountId: 'acc1', mapping, dryRun: true })
    expect(result.counts).toMatchObject({ total: 2, new: 2 })

    expect(
      await codeOf(
        importFile(deps, ctx, { bytes, accountId: 'acc1', mapping: { delimiter: '|' } }),
      ),
    ).toBe('MAPPING_INVALID')
  })

  it('recusa arquivo vazio, grande demais, desconhecido e conta inexistente ou arquivada', async () => {
    const { deps } = setup()
    expect(
      await codeOf(importFile(deps, ctx, { bytes: new Uint8Array(), accountId: 'acc1' })),
    ).toBe('FILE_EMPTY')
    const big = new Uint8Array(MAX_IMPORT_FILE_BYTES + 1)
    expect(await codeOf(importFile(deps, ctx, { bytes: big, accountId: 'acc1' }))).toBe(
      'FILE_TOO_LARGE',
    )
    const noise = new Uint8Array([0, 255, 3, 200, 7, 1, 0, 0, 9, 130])
    expect(await codeOf(importFile(deps, ctx, { bytes: noise, accountId: 'acc1' }))).toBe(
      'FORMAT_NOT_RECOGNIZED',
    )
    expect(await codeOf(importFile(deps, ctx, { bytes: OFX(), accountId: 'nao-existe' }))).toBe(
      'ACCOUNT_NOT_FOUND',
    )
    expect(await codeOf(importFile(deps, ctx, { bytes: OFX(), accountId: 'old1' }))).toBe(
      'ACCOUNT_NOT_FOUND',
    )
  })

  it('PDF: fatura exige conta de cartão, extrato exige conta comum; senha e tipo chegam ao leitor', async () => {
    const fatura: ParseResult = {
      kind: 'PDF_NUBANK_FATURA',
      warnings: [],
      statement: { dueDate: day('2026-10-15'), totalCents: 14290 },
      rows: [
        { date: day('2026-09-08'), amountCents: -4290, description: 'MERCADO EXEMPLO' },
        {
          date: day('2026-09-12'),
          amountCents: -10000,
          description: 'LOJA EXEMPLO',
          hints: { installment: { current: 1, total: 2 } },
        },
        {
          date: day('2026-09-15'),
          amountCents: 30000,
          description: 'Pagamento',
          hints: { kind: 'CARD_PAYMENT' },
        },
        {
          date: day('2026-09-20'),
          amountCents: -500,
          description: 'Juros',
          hints: { kind: 'INTEREST', categoryHint: 'Juros e encargos' },
        },
      ],
    }
    const { deps, created, pdfCalls } = setup(fatura)
    expect(await codeOf(importFile(deps, ctx, { bytes: PDF_BYTES, accountId: 'acc1' }))).toBe(
      'ACCOUNT_KIND_MISMATCH',
    )

    const result = await importFile(deps, ctx, {
      bytes: PDF_BYTES,
      accountId: 'card1',
      password: 'segredo-sintetico',
      kind: 'PDF_NUBANK_FATURA',
    })
    expect(pdfCalls.at(-1)).toEqual({ password: 'segredo-sintetico', kind: 'PDF_NUBANK_FATURA' })
    expect(result.counts).toMatchObject({ total: 4, new: 3, ignored: 1, uncategorized: 2 })
    expect(result.statement).toEqual({
      dueDate: '2026-10-15',
      closingDate: null,
      totalCents: 14290,
    })
    expect(result.warnings.map((warning) => warning.code)).toContain('NON_SPENDING_IGNORED')
    expect(created.find((txn) => txn.description === 'Juros')).toMatchObject({
      categoryId: 'cat-juros',
      review: 'REVIEWED',
    })
    expect(created.find((txn) => txn.description === 'LOJA EXEMPLO')?.notes).toBe('Parcela 1/2')

    const extrato = setup({ ...fatura, kind: 'PDF_ITAU_EXTRATO', statement: undefined })
    expect(
      await codeOf(importFile(extrato.deps, ctx, { bytes: PDF_BYTES, accountId: 'card1' })),
    ).toBe('ACCOUNT_KIND_MISMATCH')
  })

  it('PDF sem lançamentos e PDF só com movimentos ignorados', async () => {
    const empty = setup({ kind: 'PDF_ITAU_EXTRATO', rows: [], warnings: [] })
    expect(await codeOf(importFile(empty.deps, ctx, { bytes: PDF_BYTES, accountId: 'acc1' }))).toBe(
      'NO_ROWS',
    )

    const onlyPayment = setup({
      kind: 'PDF_ITAU_EXTRATO',
      warnings: [],
      unparsedLines: 2,
      rows: [
        {
          date: day('2026-09-05'),
          amountCents: -30000,
          description: 'FATURA PAGA',
          hints: { kind: 'CARD_PAYMENT' },
        },
      ],
    })
    const result = await importFile(onlyPayment.deps, ctx, { bytes: PDF_BYTES, accountId: 'acc1' })
    expect(result.counts).toMatchObject({ total: 1, new: 0, ignored: 1, error: 2 })
    expect(result.batchId).toBeNull()
    expect(onlyPayment.batchInputs).toHaveLength(0)
  })

  it('PDF que o leitor não reconhece devolve o erro do leitor', async () => {
    const { deps } = setup()
    expect(await codeOf(importFile(deps, ctx, { bytes: PDF_BYTES, accountId: 'acc1' }))).toBe(
      'PDF_LAYOUT_UNRECOGNIZED',
    )
  })

  it('não escreve nada em disco durante a importação (CA-08)', async () => {
    const spies = [
      vi.spyOn(fs, 'writeFileSync'),
      vi.spyOn(fs, 'createWriteStream'),
      vi.spyOn(fs, 'appendFileSync'),
      vi.spyOn(fsPromises, 'writeFile'),
      vi.spyOn(fsPromises, 'appendFile'),
    ]
    const { deps } = setup()
    const bytes = OFX()
    await importFile(deps, ctx, { bytes, accountId: 'acc1' })
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })
})

describe('importFile: o que não é gasto nem renda e o sinal em planilha de cartão', () => {
  const csv = (lines: string[]) => bytesOf(['Data;Descrição;Valor', ...lines].join('\n') + '\n')

  it('extrato: pagamento de fatura e transferência própria ficam de fora e aparecem como ignorados', async () => {
    const { deps, created } = setup()
    const result = await importFile(deps, ctx, {
      accountId: 'acc1',
      bytes: csv([
        '01/10/2026;MERCADO EXEMPLO;-45,90',
        '05/10/2026;PAGAMENTO DE FATURA;-300,00',
        '06/10/2026;TED MESMA TITULARIDADE;-500,00',
        '07/10/2026;APLICACAO RDB;-200,00',
        '08/10/2026;CREDITO EXEMPLO;3500,00',
      ]),
    })
    expect(result.counts).toMatchObject({ total: 5, new: 2, ignored: 3 })
    expect(result.warnings.map((warning) => warning.code)).toContain('NON_SPENDING_IGNORED')
    expect(created.map((txn) => txn.description)).toEqual(['MERCADO EXEMPLO', 'CREDITO EXEMPLO'])
  })

  it('planilha de cartão com compra positiva entra como despesa; pagamento fica de fora', async () => {
    const { deps, created } = setup()
    const result = await importFile(deps, ctx, {
      accountId: 'card1',
      bytes: csv([
        '01/10/2026;MERCADO EXEMPLO;45,90',
        '02/10/2026;LOJA EXEMPLO;100,00',
        '03/10/2026;ESTORNO LOJA EXEMPLO;-15,00',
        '04/10/2026;Pagamento recebido;-300,00',
      ]),
    })
    expect(result.counts).toMatchObject({ total: 4, new: 3, ignored: 1 })
    expect(result.warnings.map((warning) => warning.code)).toContain('SIGN_INVERTED')
    expect(created.map((txn) => txn.kind)).toEqual(['EXPENSE', 'EXPENSE', 'ADJUSTMENT'])
    expect(created[2]?.tags).toContain('estorno')
  })

  it('planilha de cartão com compra negativa não é invertida; com mapeamento do dono vale o mapeamento', async () => {
    const { deps, created } = setup()
    const lines = ['01/10/2026;MERCADO EXEMPLO;-45,90', '02/10/2026;LOJA EXEMPLO;-100,00']
    const result = await importFile(deps, ctx, { accountId: 'card1', bytes: csv(lines) })
    expect(result.warnings.map((warning) => warning.code)).not.toContain('SIGN_INVERTED')
    expect(created.map((txn) => txn.kind)).toEqual(['EXPENSE', 'EXPENSE'])

    const mapped = setup()
    await importFile(mapped.deps, ctx, {
      accountId: 'card1',
      bytes: csv(['01/10/2026;MERCADO EXEMPLO;45,90', '02/10/2026;LOJA EXEMPLO;100,00']),
      mapping: {
        delimiter: ';',
        encoding: 'utf-8',
        skipRows: 0,
        hasHeader: true,
        dateColumn: 0,
        dateFormat: 'dd/MM/yyyy',
        descriptionColumn: 1,
        amountMode: 'SIGNED',
        amountColumn: 2,
        invertSign: true,
        decimalSeparator: ',',
      },
    })
    expect(mapped.created.map((txn) => txn.kind)).toEqual(['EXPENSE', 'EXPENSE'])
  })

  it('parcelas com o mesmo dia, valor e nome longo não se confundem entre faturas', async () => {
    const name = 'LOJA EXEMPLO COM NOME BEM COMPRIDO DE VERDADE FILIAL CENTRO'
    const fatura = (current: number): ParseResult => ({
      kind: 'PDF_ITAU_FATURA',
      warnings: [],
      statement: { dueDate: day('2026-10-15'), closingDate: day('2026-10-08') },
      rows: [
        {
          date: day('2026-09-12'),
          amountCents: -12000,
          description: `${name} 0${current}/10`,
          hints: { installment: { current, total: 10 } },
        },
      ],
    })
    const first = setup(fatura(3))
    await importFile(first.deps, ctx, { bytes: PDF_BYTES, accountId: 'card1' })
    // A fatura seguinte traz a parcela 4 da mesma compra: mesma data, valor e começo do nome.
    const second = setup(fatura(4))
    second.created.push(...first.created)
    const result = await importFile(second.deps, ctx, { bytes: PDF_BYTES, accountId: 'card1' })
    expect(result.counts).toMatchObject({ new: 1, duplicate: 0 })
  })
})

describe('importFile: avisos e detalhes do CSV', () => {
  it('alerta forte não some atrás de centenas de avisos por linha', async () => {
    const warnings: ParseResult['warnings'] = [
      ...Array.from({ length: 300 }, (_, index) => ({
        code: 'UNPARSED_LINE' as const,
        message: 'Linha não entendida.',
        line: index + 1,
      })),
      { code: 'LOW_PARSE_CONFIDENCE', message: 'Baixa confiança.' },
      { code: 'TOTAL_MISMATCH', message: 'Total não fecha.' },
    ]
    const { deps } = setup({
      kind: 'PDF_ITAU_EXTRATO',
      warnings,
      unparsedLines: 300,
      rows: [
        { date: day('2026-09-05'), amountCents: -1000, description: 'MERCADO EXEMPLO' },
        {
          date: day('2026-09-06'),
          amountCents: -30000,
          description: 'FATURA PAGA',
          hints: { kind: 'CARD_PAYMENT' },
        },
      ],
    })
    const result = await importFile(deps, ctx, {
      bytes: PDF_BYTES,
      accountId: 'acc1',
      dryRun: true,
    })
    const codes = result.warnings.map((warning) => warning.code)
    expect(codes.filter((code) => code === 'UNPARSED_LINE')).toHaveLength(50)
    expect(codes).toEqual(
      expect.arrayContaining(['LOW_PARSE_CONFIDENCE', 'TOTAL_MISMATCH', 'NON_SPENDING_IGNORED']),
    )
    expect(result.counts.error).toBe(300)
  })

  it('MAPPING_REQUIRED diz se há cabeçalho e quantas linhas de preâmbulo pular', async () => {
    const { deps } = setup()
    const headerless = await importFile(deps, ctx, {
      accountId: 'acc1',
      bytes: bytesOf('01/10/2026;MERCADO EXEMPLO;-45,90\n02/10/2026;POSTO MODELO;-120,00\n'),
    }).catch((caught: unknown) => caught)
    expect((headerless as FileImportError).details).toMatchObject({ hasHeader: false, skipRows: 0 })

    const unknownHeader = await importFile(deps, ctx, {
      accountId: 'acc1',
      bytes: bytesOf('Quando;O que;Quanto\n01/10/2026;MERCADO EXEMPLO;-45,90\n'),
    }).catch((caught: unknown) => caught)
    expect((unknownHeader as FileImportError).details).toMatchObject({ hasHeader: true })
  })
})

describe('importFile: CSV com preâmbulo do banco', () => {
  const mappingFrom = (details: Record<string, unknown>) => ({
    delimiter: details.delimiter,
    encoding: 'utf-8',
    skipRows: details.skipRows,
    hasHeader: details.hasHeader,
    dateColumn: 0,
    dateFormat: 'dd/MM/yyyy',
    descriptionColumn: 1,
    amountMode: 'SIGNED',
    amountColumn: 2,
    invertSign: false,
    decimalSeparator: ',',
  })

  it.each([
    [
      'cabeçalho desconhecido depois de duas linhas de preâmbulo',
      ['Banco Exemplo', 'Periodo: setembro', 'Quando;Onde;Quanto'],
      true,
    ],
    [
      'sem cabeçalho, depois de duas linhas de preâmbulo',
      ['Banco Exemplo', 'Periodo: setembro'],
      false,
    ],
  ])(
    '%s: a tela recebe as colunas certas e todas as linhas são lidas',
    async (_name, top, hasHeader) => {
      const { deps } = setup()
      const bytes = bytesOf(
        [
          ...top,
          ...Array.from({ length: 12 }, (_, index) => {
            const dayOfMonth = String(index + 1).padStart(2, '0')
            return `${dayOfMonth}/10/2026;LOJA EXEMPLO ${index + 1};-${index + 10},00`
          }),
        ].join('\n') + '\n',
      )
      const error = (await importFile(deps, ctx, { bytes, accountId: 'acc1', dryRun: true }).catch(
        (caught: unknown) => caught,
      )) as FileImportError
      expect(error.code).toBe('MAPPING_REQUIRED')
      expect(error.details).toMatchObject({ hasHeader, skipRows: 2, delimiter: ';' })
      expect(error.details?.headers).toHaveLength(3)
      expect(error.details?.sampleRows).toHaveLength(5)

      const result = await importFile(deps, ctx, {
        bytes,
        accountId: 'acc1',
        dryRun: true,
        mapping: mappingFrom(error.details!),
      })
      expect(result.counts).toMatchObject({ total: 12, new: 12, error: 0 })
    },
  )
})

describe('mapeamento salvo e reimportação', () => {
  const mapping = {
    delimiter: ';',
    encoding: 'utf-8',
    skipRows: 0,
    hasHeader: true,
    dateColumn: 0,
    dateFormat: 'dd/MM/yyyy',
    descriptionColumn: 1,
    amountMode: 'SIGNED',
    amountColumn: 2,
    invertSign: false,
    decimalSeparator: ',',
  }
  const sheet = (header: string) => bytesOf(`${header}\n15/01/2030;LOJA SINTETICA;-12,50\n`)

  function withMappings() {
    const base = setup()
    const saved = new Map<string, object>()
    base.deps.mappings = {
      find: async (_userId, accountId) => {
        const found = saved.get(accountId)
        return found
          ? { accountId, accountName: 'Conta Teste', mapping: found, updatedAt: '' }
          : null
      },
      list: async () => [],
      save: async (_userId, accountId, value) => void saved.set(accountId, value),
      remove: async (_userId, accountId) => saved.delete(accountId),
    }
    return { ...base, saved }
  }

  it('salva só na confirmação e reaplica no mesmo cabeçalho', async () => {
    const { deps, saved } = withMappings()
    const input = { bytes: sheet('Quando;Onde;Quanto'), accountId: 'acc1' }
    await importFile(deps, { userId: 'u1' }, { ...input, mapping, dryRun: true })
    expect(saved.size).toBe(0)
    await importFile(deps, { userId: 'u1' }, { ...input, mapping })
    expect(saved.size).toBe(1)

    const next = await importFile(deps, { userId: 'u1' }, { ...input, dryRun: true })
    expect(next.savedMapping).toBe(true)
    expect(next.warnings.map((warning) => warning.code)).toContain('SAVED_MAPPING')

    await expect(
      importFile(deps, { userId: 'u1' }, { bytes: sheet('A;B;C'), accountId: 'acc1' }),
    ).rejects.toMatchObject({ code: 'MAPPING_REQUIRED' })
  })

  it('avisa na prévia que o arquivo já foi importado', async () => {
    const { deps } = setup()
    deps.findPreviousImport = async () => ({ createdAt: day('2030-02-01'), sameContent: true })
    const result = await importFile(
      deps,
      { userId: 'u1' },
      { bytes: OFX(), accountId: 'acc1', dryRun: true },
    )
    expect(result.warnings[0]).toEqual({
      code: 'ALREADY_IMPORTED',
      message: 'Este arquivo já foi importado em 01/02/2030.',
    })
  })
})
