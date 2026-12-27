import { describe, expect, it, vi } from 'vitest'

import { ImportError } from '@/server/modules/imports'
import { importFile } from '@/server/modules/imports/application/import-file'
import type { FileImportDeps } from '@/server/modules/imports/application/ports'
import { FileImportError } from '@/server/modules/imports/domain/file/types'

import { ToolError } from '../kit'
import { IMPORTACAO_TOOLS, type ImportacaoDeps } from './importacao'

/** CPF zerado, montado aqui para o literal não ficar no repositório. */
const CPF = ['000', '000', '000'].join('.') + '-00'

/** O use-case de verdade sobre dependências em memória. */
function fileImport() {
  const hashes = new Set<string>()
  const saveMapping = vi.fn(async () => {})
  const createBatch = vi.fn(async () => ({
    id: 'sintetico-lote',
    status: 'PENDING' as const,
    newCount: 0,
    duplicateCount: 0,
  }))
  const fileDeps: FileImportDeps = {
    createRefund: (userId, input) => fileDeps.ledger.createTransaction({ userId }, input),
    ledger: {
      async createTransaction(_ctx, input) {
        hashes.add(input.importHash!)
        return {} as never
      },
    },
    accounts: {
      list: async () => [{ id: 'acc1', name: 'Conta Teste', isArchived: false, type: 'CHECKING' }],
      create: async () => {
        throw new Error('não usado')
      },
    },
    categories: {
      list: async () => [],
      create: async () => {
        throw new Error('não usado')
      },
    },
    batches: {
      findByFingerprint: async () => null,
      create: createBatch,
      finish: async () => {},
      listEntries: async () => [],
      existingHashes: async (_userId, wanted) => new Set(wanted.filter((h) => hashes.has(h))),
      listRecent: async () => [],
    },
    mappings: {
      list: async () => [],
      find: async () => null,
      save: saveMapping,
      remove: async () => true,
    },
    pdf: {
      async read() {
        throw new FileImportError('PDF_PASSWORD_REQUIRED', 'Este PDF tem senha.')
      },
    },
  }
  return { fileDeps, hashes, saveMapping, createBatch }
}

function setup(file = fileImport()) {
  const deps: ImportacaoDeps = {
    listAccounts: vi.fn(async () => [{ id: 'acc1', name: 'Conta Teste' }]),
    importFile: vi.fn((userId, input) => importFile(file.fileDeps, { userId }, input)),
    listBatches: vi.fn(async () => []),
    undoBatch: vi.fn(async (_userId: string, input: { batchId: string; dryRun: boolean }) => ({
      batchId: input.batchId,
      dryRun: input.dryRun,
      alreadyUndone: false,
      status: 'PROCESSED' as const,
      removed: [
        { transactionId: 't1', date: '2030-01-15', amountCents: -1250, description: 'Sintético' },
      ],
      kept: [],
      restored: [],
    })),
    listCsvMappings: vi.fn(async () => [
      { accountId: 'acc1', accountName: 'Conta Teste', mapping: {}, updatedAt: '2030-01-15' },
    ]),
    removeCsvMapping: vi.fn(async () => true),
    ownerIdentifiers: async () => ({ names: [], cnpjs: [] }),
  }
  const call = (name: string, args: unknown) =>
    IMPORTACAO_TOOLS.find((tool) => tool.name === name)!.run(deps, { userId: 'u1' }, args)
  return { deps, call, file }
}

describe('tools de importação', () => {
  it('marca as escritas como destrutivas', () => {
    const flags = IMPORTACAO_TOOLS.map((tool) => [tool.name, tool.write, !!tool.destructive])
    expect(flags).toEqual([
      ['importar_arquivo', true, false],
      ['situacao_dos_identificadores_do_dono', false, false],
      ['listar_importacoes', false, false],
      ['desfazer_importacao', true, true],
      ['listar_mapeamentos_de_csv', false, false],
      ['remover_mapeamento_de_csv', true, true],
    ])
  })

  it('desfazer_importacao começa pela prévia e devolve valores em reais', async () => {
    const { deps, call } = setup()
    const result = await call('desfazer_importacao', { id: 'b1' })
    expect(deps.undoBatch).toHaveBeenCalledWith('u1', { batchId: 'b1', dryRun: true })
    expect(result).toMatchObject({ quantidadeApagada: 1, apagados: [{ valor: -12.5 }] })
  })

  it('devolve o erro de domínio como ToolError', async () => {
    const { deps, call } = setup()
    vi.mocked(deps.undoBatch).mockRejectedValue(
      new ImportError('IMPORT_BATCH_NOT_FOUND', 'Importação não encontrada.'),
    )
    await expect(call('desfazer_importacao', { id: 'x' })).rejects.toThrow(ToolError)
  })

  it('remove o mapeamento pelo nome da conta', async () => {
    const { deps, call } = setup()
    await call('remover_mapeamento_de_csv', { conta: 'conta teste' })
    expect(deps.removeCsvMapping).toHaveBeenCalledWith('u1', 'acc1')
    await expect(call('remover_mapeamento_de_csv', { conta: 'Outra' })).rejects.toThrow(ToolError)
  })
})

describe('importar_arquivo', () => {
  const base64 = (text: string) => Buffer.from(text).toString('base64')
  const csv = {
    account: 'conta teste',
    contentBase64: base64(
      '01/10/2026;sintetico-mercado;-45,90\n02/10/2026;sintetico-posto;-10,00\n',
    ),
  }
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

  it('começa pela prévia, sem gravar nada', async () => {
    const { call, file } = setup()
    const result = await call('importar_arquivo', { ...csv, mapping })
    expect(result).toMatchObject({ previa: true, formato: 'CSV', novos: 2, loteId: null })
    expect(file.hashes.size).toBe(0)
    expect(file.createBatch).not.toHaveBeenCalled()
    expect(file.saveMapping).not.toHaveBeenCalled()
  })

  it('grava uma vez, salva o mapeamento e reenviar não duplica', async () => {
    const { call, file } = setup()
    const args = { ...csv, mapping, dryRun: false }
    expect(await call('importar_arquivo', args)).toMatchObject({ novos: 2 })
    expect(await call('importar_arquivo', args)).toMatchObject({ novos: 0, jaExistentes: 2 })
    expect(file.hashes.size).toBe(2)
    expect(file.saveMapping).toHaveBeenCalled()
  })

  it('saveMapping false não guarda as colunas', async () => {
    const { call, file } = setup()
    await call('importar_arquivo', { ...csv, mapping, dryRun: false, saveMapping: false })
    expect(file.saveMapping).not.toHaveBeenCalled()
  })

  it('pede o mapeamento com amostra quando não reconhece as colunas', async () => {
    const { call } = setup()
    expect(await call('importar_arquivo', csv)).toMatchObject({
      precisaDeMapeamento: true,
      arquivo: { delimiter: ';' },
    })
  })

  it('recusa PDF com senha, arquivo grande, base64 inválido e conta inexistente', async () => {
    const { call, deps } = setup()
    await expect(
      call('importar_arquivo', { ...csv, contentBase64: base64('%PDF-1.7 sintetico') }),
    ).rejects.toThrow('só pode ser importado pela tela')
    await expect(
      call('importar_arquivo', { ...csv, contentBase64: base64('x'.repeat(3_000_001)) }),
    ).rejects.toThrow('maior que 3 MB')
    await expect(call('importar_arquivo', { ...csv, contentBase64: '***' })).rejects.toThrow(
      'base64',
    )
    await expect(call('importar_arquivo', { ...csv, account: 'Outra' })).rejects.toThrow(ToolError)
    expect(deps.importFile).toHaveBeenCalledTimes(1)
  })
})

describe('amostra e limite do arquivo', () => {
  it('redige também os cabeçalhos: sem cabeçalho eles são a primeira linha', async () => {
    const { call, deps } = setup()
    vi.mocked(deps.importFile).mockRejectedValue(
      new FileImportError('MAPPING_REQUIRED', 'Indique as colunas.', {
        headers: [`CPF ${CPF}`, 'sintetico'],
        sampleRows: [[`CPF ${CPF}`]],
      }),
    )
    const result = await call('importar_arquivo', {
      account: 'Conta Teste',
      contentBase64: 'c2ludGV0aWNv',
    })
    expect(JSON.stringify(result)).not.toContain(CPF)
    expect(result).toMatchObject({ arquivo: { headers: ['', 'sintetico'] } })
  })

  it('recusa pelo comprimento do base64, sem decodificar', async () => {
    const { call } = setup()
    const contentBase64 = 'A'.repeat(4_000_004)
    const decode = vi.spyOn(Buffer, 'from')
    await expect(
      call('importar_arquivo', { account: 'Conta Teste', contentBase64 }),
    ).rejects.toThrow('maior que 3 MB')
    expect(decode).not.toHaveBeenCalled()
    decode.mockRestore()
  })
})
