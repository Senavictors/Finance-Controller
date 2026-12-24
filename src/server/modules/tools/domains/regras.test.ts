import { describe, expect, it, vi } from 'vitest'

import type { CategoryRecord } from '@/server/modules/categories'
import type { LedgerTxn } from '@/server/modules/ledger'
import { createInMemoryRuleRepository, createRulesService } from '@/server/modules/rules'
import { createInMemoryIdempotencyRepository, createRunOnce } from '@/server/modules/idempotency'

import { ToolError } from '../kit'
import { REGRAS_TOOLS, type RegrasDeps } from './regras'

const category = (id: string, key: string, type: 'EXPENSE' | 'INCOME' = 'EXPENSE') =>
  ({ id, key, name: `sintetico-${key}`, type, isArchived: false }) as CategoryRecord

const txn = (id: string, patch: Partial<LedgerTxn> = {}) =>
  ({
    id,
    accountId: 'a1',
    categoryId: null,
    merchantId: null,
    kind: 'EXPENSE',
    amount: -1500,
    date: new Date('2030-01-05T12:00:00.000Z'),
    description: 'PAG*PADARIA SINTETICA SAO PAULO BR',
    rawDescription: null,
    review: 'NEEDS_REVIEW',
    tags: [],
    userLocked: {},
    excludeFromBudget: false,
    ...patch,
  }) as LedgerTxn

function setup() {
  const transactions = [
    txn('t1'),
    txn('t2', { userLocked: { categoryId: true } }),
    txn('t3', { categoryId: 'c2' }),
    txn('t4', { kind: 'TRANSFER' }),
    txn('t5', { description: 'Outra loja sintetica' }),
  ]
  const apply = vi.fn(async () => {})
  const categories = [category('c1', 'padaria'), category('c2', 'mercado')]
  const rules = createRulesService({
    rules: createInMemoryRuleRepository(),
    categories: { listByUser: async () => categories },
    transactions: { list: async () => transactions, apply },
    merchants: { resolve: async () => ({ id: 'm1' }) },
    clock: () => new Date('2030-02-01T12:00:00.000Z'),
  })
  const deps: RegrasDeps = {
    runOnce: createRunOnce(createInMemoryIdempotencyRepository()),
    rules,
    listCategories: async () => categories,
    listAccounts: async () => [{ id: 'a1', name: 'sintetico-corrente' }],
  }
  const run = (name: string, args: unknown = {}) =>
    REGRAS_TOOLS.find((t) => t.name === name)!.run(deps, { userId: 'u1' }, args)
  return { run, apply, rules }
}

const padaria = {
  name: 'sintetico-padaria',
  conditions: [{ field: 'merchant', op: 'contains', value: 'padaria' }],
  category: 'padaria',
}

describe('tools de regras', () => {
  it('publica as seis ferramentas com as marcas de escrita', () => {
    expect(REGRAS_TOOLS.map((t) => [t.name, t.write, Boolean(t.destructive)])).toEqual([
      ['listar_regras', false, false],
      ['criar_regra', true, false],
      ['atualizar_regra', true, false],
      ['excluir_regra', true, true],
      ['testar_regra', false, false],
      ['aplicar_regras', true, false],
    ])
  })

  it('cria, lista com nomes, atualiza e exclui', async () => {
    const { run } = setup()
    await run('criar_regra', {
      ...padaria,
      conditions: [
        ...padaria.conditions,
        { field: 'account', op: 'equals', value: 'Sintetico-Corrente' },
      ],
    })
    const listed = JSON.stringify(await run('listar_regras'))
    expect(listed).toContain('sintetico-corrente')
    expect(listed).toContain('sintetico-padaria')

    await run('atualizar_regra', { rule: 'sintetico-padaria', active: false, priority: 5 })
    expect(await run('listar_regras')).toMatchObject({
      regras: [{ ativa: false, prioridade: 5 }],
    })
    await run('excluir_regra', { rule: 'sintetico-padaria' })
    expect(await run('listar_regras')).toEqual({ regras: [] })
  })

  it('testar e dryRun não gravam; aplicar grava só o sem categoria e destravado', async () => {
    const { run, apply } = setup()
    expect(await run('testar_regra', padaria)).toMatchObject({ casaram: 3, mudam: 2, travados: 1 })
    await run('criar_regra', padaria)
    expect(await run('aplicar_regras', { dryRun: true })).toMatchObject({
      previa: true,
      mudam: 1,
      travados: 1,
    })
    expect(apply).not.toHaveBeenCalled()

    await run('aplicar_regras', {})
    expect(apply).toHaveBeenCalledExactlyOnceWith('u1', 't1', { categoryId: 'c1' })
    expect(await run('listar_regras')).toMatchObject({ regras: [{ vezesAplicada: 1 }] })
  })

  it('recusa regex perigosa, categoria desconhecida e regra sem ação', async () => {
    const { run } = setup()
    await expect(
      run('criar_regra', {
        ...padaria,
        conditions: [{ field: 'description', op: 'regex', value: '(a+)+$' }],
      }),
    ).rejects.toThrow('quantificadores')
    await expect(run('criar_regra', { ...padaria, category: 'nada' })).rejects.toThrow(ToolError)
    await expect(run('criar_regra', { ...padaria, category: undefined })).rejects.toThrow(ToolError)
  })

  it('classify não troca categoria informada nem usa categoria de outro tipo', async () => {
    const { run, rules } = setup()
    await run('criar_regra', { ...padaria, tags: ['cafe'] })
    const item = {
      description: 'PADARIA SINTETICA',
      amountCents: 1500,
      accountId: 'a1',
      kind: 'EXPENSE',
    }
    const [free, informed, income] = await rules.classify('u1', [
      item,
      { ...item, categoryId: 'c2' },
      { ...item, kind: 'INCOME' },
    ])
    expect(free!.patch).toEqual({ categoryId: 'c1', tags: ['cafe'] })
    expect(informed!.patch).toEqual({ tags: ['cafe'] })
    expect(income!.patch).toEqual({ tags: ['cafe'] })
  })
})

describe('idempotência por clientRequestId (regras)', () => {
  it('repetir criar_regra mantém uma só regra', async () => {
    const { run, rules } = setup()
    const args = { ...padaria, clientRequestId: 'sintetico-pedido-1' }
    await run('criar_regra', args)
    expect(await run('criar_regra', args)).toMatchObject({ jaExistia: true })
    expect(await rules.listRules('u1')).toHaveLength(1)
  })
})
