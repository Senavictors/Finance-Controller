import { describe, expect, it } from 'vitest'

import type { BudgetLedgerRow } from '@/server/modules/budget'
import { createInMemoryBudgetRepository } from '@/server/modules/budget/infra/in-memory-budget-repository'
import { USER, day, makeLedgerEnv } from '@/server/modules/ledger/testing'
import { getTransportOverview } from '@/server/modules/transport'

import { handleMcpMessage } from '../mcp'
import { findTool, listTools, type ToolDeps } from '../registry'
import type { TransporteDeps } from './transporte'

const TODAY = '2026-10-20'

const CATEGORIES = ['transporte', 'mercado'].map((id) => ({
  userId: USER,
  id,
  key: id,
  name: `sintetico-${id}`,
  parentId: null,
  icon: null,
  colorKey: null,
  isArchived: false,
}))

async function setup() {
  const env = makeLedgerEnv()
  const create = async (categoryId: string) => {
    const { transaction } = await env.svc.createTransaction(env.ctx, {
      accountId: 'acc-a',
      kind: 'EXPENSE',
      amount: 1_850,
      date: day('2026-10-06'),
      description: 'Corrida Exemplo',
      categoryId,
    })
    return transaction.id
  }
  const ride = await create('transporte')
  const market = await create('mercado')
  const row: BudgetLedgerRow = {
    id: ride,
    date: '2026-10-06',
    amount: -1_850,
    categoryId: 'transporte',
    kind: 'EXPENSE',
    status: 'CLEARED',
    excludeFromBudget: false,
    refundOf: null,
    tags: [],
    description: 'Corrida Exemplo',
  }
  const { repo } = createInMemoryBudgetRepository({
    categories: CATEGORIES.map((item) => ({ ...item })),
    transactions: [{ ...row, userId: USER }],
  })
  const income = { listIncomeRules: async () => [] }
  const transporte: TransporteDeps = {
    budget: { repo, income },
    income,
    categories: { listCategories: async () => CATEGORIES },
    ledger: env.svc,
    today: () => TODAY,
  }
  const deps = { dominios: { transporte } } as unknown as ToolDeps
  const call = (name: string, args: unknown = {}, writeEnabled = true) =>
    handleMcpMessage(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      deps,
      { userId: USER },
      { writeEnabled },
    )
  const output = async (name: string, args: unknown = {}) => {
    const response = (await call(name, args)) as unknown as {
      result: { isError: boolean; content: [{ text: string }] }
    }
    const { text } = response.result.content[0]
    return response.result.isError ? { erro: text } : JSON.parse(text)
  }
  const tags = (id: string) => env.repo.txns.get(id)!.tags
  return { env, transporte, ride, market, call, output, tags }
}

describe('tools de transporte', () => {
  it('publica a leitura sempre e a escrita só com escrita habilitada', async () => {
    const readOnly = listTools({ writeEnabled: false }).map((tool) => tool.name)
    expect(readOnly).toContain('consultar_transporte')
    expect(readOnly).not.toContain('marcar_finalidade_de_transporte')
    expect(findTool('marcar_finalidade_de_transporte', { writeEnabled: true })?.write).toBe(true)

    const { call, ride, tags } = await setup()
    const args = { ids: [ride], finalidade: 'trabalho' }
    expect(await call('marcar_finalidade_de_transporte', args, false)).toMatchObject({
      error: { code: -32602 },
    })
    expect(tags(ride)).toEqual([])
  })

  it('consultar devolve os números do caso de uso, em reais e em português', async () => {
    const { output, transporte, ride } = await setup()
    const source = await getTransportOverview(USER, { today: TODAY }, transporte)
    const result = await output('consultar_transporte')
    expect(result).toMatchObject({
      hoje: TODAY,
      teto: null,
      resta: null,
      gasto: source.spentCents / 100,
      porFinalidade: { trabalho: 0, pessoal: 0, aMarcar: 18.5 },
      diasPresenciais: null,
      quantidadeAMarcar: 1,
      gastos: [{ id: ride, valor: 18.5, finalidade: null, sugestao: null }],
    })
    expect(JSON.stringify(result)).not.toContain('Cents')
  })

  it('marca, devolve a anterior e não regrava na repetição', async () => {
    const { output, ride, tags } = await setup()
    const mark = (finalidade: string | null) =>
      output('marcar_finalidade_de_transporte', { ids: [ride], finalidade })
    expect(await mark('pessoal')).toEqual({
      finalidade: 'pessoal',
      alterados: [{ id: ride, finalidadeAnterior: null }],
    })
    expect(tags(ride)).toEqual(['pessoal'])
    expect((await mark('pessoal')).alterados).toEqual([])
    expect((await mark(null)).alterados).toEqual([{ id: ride, finalidadeAnterior: 'pessoal' }])
    expect(tags(ride)).toEqual([])
  })

  it('erros em português; um id inválido derruba o lote', async () => {
    const { output, ride, market, tags } = await setup()
    const mark = (ids: string[], finalidade: string = 'trabalho') =>
      output('marcar_finalidade_de_transporte', { ids, finalidade })
    expect((await mark([ride, market])).erro).toBe(`Este gasto não é de transporte. (id ${market})`)
    expect((await mark([ride, 'sintetico-outro'])).erro).toContain('Gasto não encontrado.')
    expect((await mark([ride, ride])).erro).toBe('Há um gasto repetido na lista.')
    expect((await mark([])).erro).toContain('Argumentos inválidos')
    expect((await mark([ride], 'lazer')).erro).toContain('Argumentos inválidos')
    expect(tags(ride)).toEqual([])
  })
})
