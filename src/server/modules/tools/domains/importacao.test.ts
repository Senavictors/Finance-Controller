import { describe, expect, it, vi } from 'vitest'

import { ImportError } from '@/server/modules/imports'

import { ToolError } from '../kit'
import { IMPORTACAO_TOOLS, type ImportacaoDeps } from './importacao'

function setup() {
  const deps: ImportacaoDeps = {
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
    })),
    listCsvMappings: vi.fn(async () => [
      { accountId: 'acc1', accountName: 'Conta Teste', mapping: {}, updatedAt: '2030-01-15' },
    ]),
    removeCsvMapping: vi.fn(async () => true),
  }
  const call = (name: string, args: unknown) =>
    IMPORTACAO_TOOLS.find((tool) => tool.name === name)!.run(deps, { userId: 'u1' }, args)
  return { deps, call }
}

describe('tools de importação', () => {
  it('marca as escritas como destrutivas', () => {
    const flags = IMPORTACAO_TOOLS.map((tool) => [tool.name, tool.write, !!tool.destructive])
    expect(flags).toEqual([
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
