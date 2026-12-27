import { describe, expect, it, vi } from 'vitest'

import { analyze } from '@/server/modules/reports'

import { handleMcpMessage } from './mcp'
import type { ToolDeps } from './registry'

function setup() {
  const deps: ToolDeps = {
    getReport: vi.fn(async (_userId, period) => analyze([], period)),
    listTxns: vi.fn(async () => []),
    listAccounts: vi.fn(async () => [{ name: 'Conta Teste', type: 'CHECKING', balance: 0 }]),
    listCategories: vi.fn(async () => [
      { id: 'cat-1', key: 'mercado', name: 'Mercado', type: 'EXPENSE', parent: null },
    ]),
    importEntries: vi.fn(
      async (_userId, input) =>
        ({
          imported: input.entries.length,
          possibleDuplicates: [],
          recognizedTransfers: [],
          possibleTransfers: [],
          unpairedTransfers: [],
          recognizedCardPayments: [],
          pendingCardPayments: [],
          linkedRefunds: [],
          possibleRefunds: [],
          duplicateEntries: [],
          ownerConfigured: false,
        }) as never,
    ),
    updateTxn: vi.fn(async () => {}),
    deleteTxn: vi.fn(async () => {}),
  }
  return deps
}

const ctx = { userId: 'user-1' }
const call = (deps: ToolDeps, method: string, params?: unknown, writeEnabled = true) =>
  handleMcpMessage({ jsonrpc: '2.0', id: 1, method, params }, deps, ctx, { writeEnabled })

type Ok = { result: Record<string, never> & { tools: Array<{ name: string }> } }
const textOf = (response: unknown) =>
  (response as { result: { content: Array<{ text: string }>; isError: boolean } }).result

describe('handleMcpMessage', () => {
  it('negocia a versão do protocolo no initialize', async () => {
    const response = await call(setup(), 'initialize', { protocolVersion: '2025-06-18' })
    expect(response).toMatchObject({
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
    })
    const fallback = await call(setup(), 'initialize', { protocolVersion: '1999-01-01' })
    expect(fallback).toMatchObject({ result: { protocolVersion: '2025-11-25' } })
  })

  it('notificações não têm resposta e mensagem inválida vira erro', async () => {
    const deps = setup()
    expect(
      await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, deps, ctx, {
        writeEnabled: false,
      }),
    ).toBeNull()
    expect(await handleMcpMessage('x', deps, ctx, { writeEnabled: false })).toMatchObject({
      error: { code: -32600 },
    })
    expect(await call(deps, 'resources/list')).toMatchObject({ error: { code: -32601 } })
  })

  it('só publica tools de escrita com a escrita habilitada', async () => {
    const readOnly = (await call(setup(), 'tools/list', {}, false)) as unknown as Ok
    const names = readOnly.result.tools.map((tool) => tool.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'resumo_financeiro',
        'listar_lancamentos',
        'listar_contas_e_categorias',
      ]),
    )
    for (const write of [
      'importar_lancamentos',
      'excluir_lancamento',
      'criar_conta',
      'pagar_fatura',
    ])
      expect(names).not.toContain(write)

    const full = (await call(setup(), 'tools/list')) as unknown as Ok
    expect(full.result.tools.map((tool) => tool.name)).toContain('importar_lancamentos')
    for (const tool of full.result.tools as unknown as Array<Record<string, unknown>>) {
      expect(tool.inputSchema).toMatchObject({ type: 'object' })
      expect(tool.annotations).toHaveProperty('readOnlyHint')
      expect((tool.name as string).length).toBeLessThanOrEqual(64)
    }
  })

  it('recusa tool de escrita quando a escrita está desligada', async () => {
    const deps = setup()
    const response = await call(
      deps,
      'tools/call',
      { name: 'excluir_lancamento', arguments: { id: 'a' } },
      false,
    )
    expect(response).toMatchObject({ error: { code: -32602 } })
    expect(deps.deleteTxn).not.toHaveBeenCalled()
  })

  it('importa pelo use-case com o usuário do contexto', async () => {
    const deps = setup()
    const args = {
      source: 'fonte-teste',
      entries: [
        {
          externalId: 'x1',
          date: '2030-01-15',
          amountCents: 1250,
          kind: 'expense',
          account: 'Conta Teste',
          description: 'Compra sintética',
        },
      ],
    }
    const response = await call(deps, 'tools/call', {
      name: 'importar_lancamentos',
      arguments: args,
    })
    expect(textOf(response).isError).toBe(false)
    expect(deps.importEntries).toHaveBeenCalledWith('user-1', args)
  })

  it('argumento inválido volta como erro da tool, sem chamar o use-case', async () => {
    const deps = setup()
    const response = await call(deps, 'tools/call', {
      name: 'importar_lancamentos',
      arguments: { source: 'Fonte Inválida', entries: [] },
    })
    expect(textOf(response).isError).toBe(true)
    expect(textOf(response).content[0]!.text).toContain('Argumentos inválidos')
    expect(deps.importEntries).not.toHaveBeenCalled()
  })

  it('não vaza detalhe de erro interno', async () => {
    const deps = setup()
    deps.deleteTxn = vi.fn(async () => {
      throw new Error('connection refused at 10.0.0.1')
    })
    const response = await call(deps, 'tools/call', {
      name: 'excluir_lancamento',
      arguments: { id: 'a' },
    })
    expect(textOf(response)).toMatchObject({ isError: true })
    expect(textOf(response).content[0]!.text).toBe('Falha ao executar a tool.')
  })

  it('atualizar resolve a categoria pelo nome', async () => {
    const deps = setup()
    await call(deps, 'tools/call', {
      name: 'atualizar_lancamento',
      arguments: { id: 't1', category: 'Mercado', amountCents: 500 },
    })
    expect(deps.updateTxn).toHaveBeenCalledWith('user-1', 't1', {
      categoryId: 'cat-1',
      amount: 500,
    })
    const missing = await call(deps, 'tools/call', {
      name: 'atualizar_lancamento',
      arguments: { id: 't1', category: 'Inexistente' },
    })
    expect(textOf(missing).content[0]!.text).toContain('Categoria não encontrada')
  })
})
