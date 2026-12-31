import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AccountView } from '@/server/modules/accounts'
import {
  getAvailable,
  getBudgetCycle,
  getFlex,
  upsertBudgetCycle,
  upsertBudgetLine,
  type AvailableDeps,
  type BudgetDeps,
  type BudgetLedgerRow,
} from '@/server/modules/budget'
import { createInMemoryAvailableReader } from '@/server/modules/budget/infra/in-memory-available-reader'
import { createInMemoryBudgetRepository } from '@/server/modules/budget/infra/in-memory-budget-repository'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import type { ImportDeps } from '@/server/modules/imports/application/ports'
import { createLedgerService } from '@/server/modules/ledger'
import { InMemoryLedgerRepository, USER } from '@/server/modules/ledger/testing'

import { handleMcpMessage } from './mcp'
import { findTool, TOOLS, type ToolDeps } from './registry'
import { NO_LIMIT_CHANGED, SPENDING_LIMIT_TOOLS } from './spending-limits'

const TODAY = '2026-10-20'
const ACCOUNT = 'sintetico-corrente'

const category = (id: string, name: string, parentId: string | null = null, key = id) => ({
  userId: USER,
  id,
  key,
  name,
  parentId,
  icon: null,
  colorKey: null,
  isArchived: false,
})
const CATEGORIES = [
  category('transporte', 'sintetico-transporte'),
  category('comida', 'sintetico-comida'),
  category('restaurantes', 'sintetico-restaurantes', 'comida'),
  category('lazer', 'sintetico-lazer'),
]

async function setup() {
  let seq = 0
  const ledgerRepo = new InMemoryLedgerRepository()
  const ledger = createLedgerService({
    repo: ledgerRepo,
    clock: () => new Date(`${TODAY}T15:00:00.000Z`),
    uuid: () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
  })
  ledgerRepo.addAccount({ id: 'a1', userId: USER, type: 'CHECKING', name: ACCOUNT })

  const { repo, store } = createInMemoryBudgetRepository({ categories: CATEGORIES })
  const listRows = repo.listCycleTransactions
  // O orçamento lê o que o ledger gravou, como no banco real.
  repo.listCycleTransactions = async (userId, window) => {
    store.transactions = [...ledgerRepo.txns.values()].map((txn) => ({
      userId: txn.userId,
      id: txn.id,
      date: txn.date.toISOString().slice(0, 10),
      amount: txn.amount,
      categoryId: txn.categoryId,
      kind: txn.kind as BudgetLedgerRow['kind'],
      status: txn.status as BudgetLedgerRow['status'],
      excludeFromBudget: txn.excludeFromBudget,
      refundOf: null,
    }))
    return listRows(userId, window)
  }
  const budget: BudgetDeps = { repo, income: { listIncomeRules: async () => [] } }
  await upsertBudgetCycle(USER, { today: TODAY, flexCents: 300_000 }, budget)
  for (const [label, categoryId, plannedCents] of [
    ['Transporte', 'transporte', 60_000],
    ['Comida fora', 'comida', 90_000],
    ['Restaurantes', 'restaurantes', 40_000],
  ] as const) {
    await upsertBudgetLine(
      USER,
      { today: TODAY, bucket: 'FLEX', label, categoryId, plannedCents },
      budget,
    )
  }
  const available: AvailableDeps = {
    budget,
    reader: createInMemoryAvailableReader({}).reader,
    listDebtObligations: async () => [],
  }

  const views = [{ id: 'a1', name: ACCOUNT, type: 'CHECKING', isArchived: false } as AccountView]
  const importDeps: ImportDeps = {
    ledger,
    createRefund: (userId: string, input: Parameters<typeof ledger.createTransaction>[1]) =>
      ledger.createTransaction({ userId }, input),
    reconciledUntil: async () => new Map(),
    accounts: {
      list: async () => views,
      create: async () => {
        throw new Error('sintetico: não cria conta')
      },
    },
    categories: {
      list: async () => CATEGORIES.map((item) => ({ ...item, type: 'EXPENSE' as const })),
      create: async () => {
        throw new Error('sintetico: não cria categoria')
      },
    },
    batches: {
      findByFingerprint: async () => null,
      create: async () => ({ id: 'lote-1', status: 'PENDING', newCount: 0, duplicateCount: 0 }),
      finish: async () => {},
      listEntries: async () => [],
      existingHashes: async () => new Set(),
      listRecent: async () => [],
    },
  } as unknown as ImportDeps

  const byRequest = new Map<string, string>()
  const planning = {
    today: () => TODAY,
    listCategories: async () => CATEGORIES,
    listAccounts: async () => views,
    getFlex: vi.fn((userId: string, today: string) => getFlex(userId, { today }, budget)),
    getBudgetCycle: (userId: string, today: string) => getBudgetCycle(userId, { today }, budget),
    getAvailable: (userId: string, today: string) => getAvailable(userId, { today }, available),
    upsertBudgetCycle: (userId: string, input: Parameters<typeof upsertBudgetCycle>[1]) =>
      upsertBudgetCycle(userId, input, budget),
  }
  const contas = {
    listAccounts: async () => ({ accounts: views }),
    listCategories: async () => CATEGORIES,
    async createTransaction(userId: string, input: never, clientRequestId?: string) {
      const known = clientRequestId ? byRequest.get(clientRequestId) : undefined
      if (known) return { transaction: ledgerRepo.txns.get(known)!, duplicate: true }
      const created = await ledger.createTransaction({ userId }, input)
      if (clientRequestId) byRequest.set(clientRequestId, created.transaction.id)
      return { ...created, duplicate: false }
    },
  }
  const deps = {
    listCategories: async () => CATEGORIES,
    importEntries: (userId: string, input: Parameters<typeof importEntries>[2]) =>
      importEntries(importDeps, { userId }, input),
    updateTxn: async (userId: string, id: string, patch: object) => {
      await ledger.updateTransaction({ userId }, id, patch)
    },
    deleteTxn: async (userId: string, id: string) => {
      await ledger.deleteTransaction({ userId }, id)
    },
    dominios: { contas, planejamento: planning },
  } as unknown as ToolDeps

  const call = async (name: string, args: object = {}) =>
    (await findTool(name, { writeEnabled: true })!.run(deps, { userId: USER }, args)) as Record<
      string,
      never
    >

  return { call, deps, planning, ledgerRepo }
}

const expense = (categoryId: string | undefined, cents: number, extra: object = {}) => ({
  date: TODAY,
  amountCents: cents,
  kind: 'expense',
  account: ACCOUNT,
  description: 'sintetico-gasto',
  ...(categoryId ? { category: categoryId } : {}),
  ...extra,
})

interface Changed {
  nome: string
  gasto: number
  restante: number
  cabe: number
  diferencaNoGasto: number
}
const changed = (result: unknown) =>
  (result as { limitesDoCiclo: { mudaram: Changed[] } }).limitesDoCiclo.mudaram
const summary = (result: unknown) =>
  changed(result).map((item) => [item.nome, item.diferencaNoGasto, item.restante])

afterEach(() => vi.restoreAllMocks())

describe('limites nas leituras', () => {
  it('consultar_orcamento traz limites, restante e dentroDe, sem contar o sublimite duas vezes', async () => {
    const env = await setup()
    await env.call('criar_lancamento', expense('restaurantes', 38_000))
    await env.call('criar_lancamento', expense('comida', 32_000))
    const view = await env.call('consultar_orcamento')

    expect(view.limites).toMatchObject({
      itens: [
        { nome: 'Transporte', categoria: 'sintetico-transporte', dentroDe: null, restante: 600 },
        {
          nome: 'Comida fora',
          limite: 900,
          gasto: 700,
          restante: 200,
          cabe: 200,
          situacao: 'OK',
        },
        {
          nome: 'Restaurantes',
          dentroDe: 'Comida fora',
          gasto: 380,
          restante: 20,
          cabe: 20,
          situacao: 'WARN',
        },
        { nome: 'Lazer e outros', categoria: null, dentroDe: null, limite: 1500, restante: 1500 },
      ],
      reservado: 1500,
      acimaDoFlex: 0,
      oQueEntraEmLazerEOutros: [],
    })
    expect(Object.keys((view.limites as { itens: object[] }).itens[0]!)).toEqual([
      'nome',
      'categoria',
      'dentroDe',
      'limite',
      'gasto',
      'restante',
      'cabe',
      'percentual',
      'ritmo',
      'situacao',
    ])
    expect(view.linhas).toMatchObject([
      { nome: 'Transporte', gasto: 0, restante: 600, dentroDe: null },
      { nome: 'Comida fora', gasto: 700, restante: 200, dentroDe: null },
      { nome: 'Restaurantes', gasto: 380, restante: 20, dentroDe: 'Comida fora' },
    ])
    expect(view.totais).toMatchObject({ flexPlanejadoNasLinhas: 1500 })
    expect(view).toHaveProperty('watchlist')
    expect(view).not.toHaveProperty('limitesDoCiclo')
  })

  it('linha sem gasto calculado tem restante nulo; definir_flex usa o mesmo total', async () => {
    const env = await setup()
    env.planning.getFlex.mockClear()
    const result = await env.call('definir_flex', { flexCents: 200_000 })
    expect(result.totais).toMatchObject({ flexPlanejadoNasLinhas: 1500 })
    expect(result).not.toHaveProperty('limitesDoCiclo')
    expect(env.planning.getFlex).toHaveBeenCalledTimes(1)
  })

  it('consultar_disponivel traz os mesmos limites e o que falta cobrir', async () => {
    const env = await setup()
    await env.call('criar_lancamento', expense('lazer', 12_000))
    const [budget, available] = [
      await env.call('consultar_orcamento'),
      await env.call('consultar_disponivel'),
    ]
    const { faltaCobrir, ...limites } = available.limites as Record<string, never>
    expect(limites).toEqual(budget.limites)
    // Sem saldo em conta, tudo o que resta nos limites principais falta cobrir.
    expect(faltaCobrir).toBeGreaterThan(0)
    expect(limites).toMatchObject({
      oQueEntraEmLazerEOutros: [{ categoria: 'sintetico-lazer', gasto: 120 }],
    })
  })
})

describe('limitesDoCiclo nas escritas', () => {
  it('devolve só o limite que mudou e mantém a resposta original', async () => {
    const env = await setup()
    const result = await env.call('criar_lancamento', expense('lazer', 12_000))
    expect(result).toMatchObject({
      valor: -120,
      conta: ACCOUNT,
      situacao: 'CLEARED',
      jaExistia: false,
    })
    expect(Object.keys(result)).toEqual([
      'id',
      'data',
      'valor',
      'conta',
      'situacao',
      'jaExistia',
      'limitesDoCiclo',
    ])
    expect(result.limitesDoCiclo).toEqual({
      mudaram: [
        expect.objectContaining({
          nome: 'Lazer e outros',
          categoria: null,
          limite: 1500,
          gasto: 120,
          restante: 1380,
          cabe: 1380,
          diferencaNoGasto: 120,
        }),
      ],
    })
  })

  it('gasto na subcategoria muda o limite da mãe e o sublimite, com o nome do pai', async () => {
    const env = await setup()
    const result = await env.call('criar_lancamento', expense('restaurantes', 5_000))
    expect(changed(result)).toMatchObject([
      { nome: 'Comida fora', restante: 850, diferencaNoGasto: 50 },
      { nome: 'Restaurantes', dentroDe: 'Comida fora', restante: 350, diferencaNoGasto: 50 },
    ])
    // A mãe quase no fim encolhe o que cabe no sublimite, sem gasto nele.
    const squeeze = await env.call('criar_lancamento', expense('comida', 70_000))
    expect(changed(squeeze)).toMatchObject([
      { nome: 'Comida fora', restante: 150, diferencaNoGasto: 700 },
      { nome: 'Restaurantes', cabe: 150, restante: 350, diferencaNoGasto: 0 },
    ])
  })

  it('troca de categoria muda dois limites em sentidos opostos; exclusão devolve', async () => {
    const env = await setup()
    const { id } = await env.call('criar_lancamento', expense('lazer', 3_000))
    const moved = await env.call('atualizar_lancamento', { id, category: 'transporte' })
    expect(moved.ok).toBe(true)
    expect(summary(moved)).toEqual([
      ['Transporte', 30, 570],
      ['Lazer e outros', -30, 1500],
    ])
    expect(summary(await env.call('excluir_lancamento', { id }))).toEqual([
      ['Transporte', -30, 600],
    ])
  })

  it('lançamento de ciclo passado não muda limite nenhum', async () => {
    const env = await setup()
    const result = await env.call(
      'criar_lancamento',
      expense('transporte', 1_000, { date: '2026-09-15' }),
    )
    expect(result.limitesDoCiclo).toEqual({ mudaram: [], motivo: NO_LIMIT_CHANGED })
  })

  it('repetir com o mesmo clientRequestId lê na hora e nada muda', async () => {
    const env = await setup()
    const args = expense('transporte', 1_000, { clientRequestId: 'sintetico-pedido-1' })
    expect(summary(await env.call('criar_lancamento', args))).toEqual([['Transporte', 10, 590]])
    const again = await env.call('criar_lancamento', args)
    expect(again.jaExistia).toBe(true)
    expect(again.limitesDoCiclo).toEqual({ mudaram: [], motivo: NO_LIMIT_CHANGED })
  })

  it('lote importado muda vários limites; dryRun não lê nada', async () => {
    const env = await setup()
    const batch = {
      source: 'sintetico-lote',
      entries: [
        ['sintetico-1', 'transporte', 1_000],
        ['sintetico-2', 'restaurantes', 2_000],
        ['sintetico-3', 'lazer', 4_000],
      ].map(([externalId, categoryId, amountCents]) => ({
        externalId,
        date: TODAY,
        amountCents,
        kind: 'expense',
        account: ACCOUNT,
        category: categoryId,
        description: externalId,
      })),
    }
    env.planning.getFlex.mockClear()
    const preview = await env.call('importar_lancamentos', { ...batch, dryRun: true })
    expect(preview).not.toHaveProperty('limitesDoCiclo')
    expect(env.planning.getFlex).not.toHaveBeenCalled()

    const result = await env.call('importar_lancamentos', batch)
    expect(result.imported).toBe(3)
    expect(summary(result)).toEqual([
      ['Transporte', 10, 590],
      ['Comida fora', 20, 880],
      ['Restaurantes', 20, 380],
      ['Lazer e outros', 40, 1460],
    ])
    expect(env.planning.getFlex).toHaveBeenCalledTimes(2)
  })

  it.each(['antes', 'depois'])(
    'falha na leitura %s de gravar não vira erro e o log só leva o nome',
    async (moment) => {
      const env = await setup()
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      const real = env.planning.getFlex.getMockImplementation()!
      env.planning.getFlex.mockReset()
      if (moment === 'depois') env.planning.getFlex.mockImplementationOnce(real)
      env.planning.getFlex.mockRejectedValue(new RangeError('sintetico-valor-sigiloso'))

      const result = await env.call('criar_lancamento', expense('transporte', 1_000))
      expect(result).toMatchObject({ valor: -10, limitesDoCiclo: null })
      expect(env.ledgerRepo.txns.size).toBe(1)
      expect(log.mock.calls).toEqual([['[tools] falha ao ler os limites do ciclo:', 'RangeError']])
    },
  )

  it('erro da própria escrita sobe igual', async () => {
    const env = await setup()
    await expect(env.call('excluir_lancamento', { id: 'nao-existe' })).rejects.toThrow(
      'Lançamento não encontrado',
    )
  })

  it('cobre as 19 escritas, só elas, e MCP_WRITE_ENABLED desligado não as publica', async () => {
    const env = await setup()
    expect(SPENDING_LIMIT_TOOLS.size).toBe(19)
    for (const name of SPENDING_LIMIT_TOOLS) {
      expect(TOOLS.find((tool) => tool.name === name)?.write).toBe(true)
      expect(findTool(name, { writeEnabled: false })).toBeNull()
    }
    expect(TOOLS).toHaveLength(117)

    env.planning.getFlex.mockClear()
    const reply = await handleMcpMessage(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'criar_lancamento', arguments: expense('lazer', 100) },
      },
      env.deps,
      { userId: USER },
      { writeEnabled: false },
    )
    expect(reply).toHaveProperty('error')
    expect(env.planning.getFlex).not.toHaveBeenCalled()
    expect(env.ledgerRepo.txns.size).toBe(0)
  })

  it('simulação por padrão não lê os limites', async () => {
    const env = await setup()
    env.planning.getFlex.mockClear()
    const linked = { dryRun: true, linked: [], refused: [] }
    const estornos = { apply: async () => linked, listAccounts: async () => [] }
    const importacao = {
      listAccounts: async () => [],
      undoBatch: async () => {
        throw new Error('sintetico')
      },
    }
    const deps = {
      dominios: { planejamento: env.planning, estornos, importacao },
    } as unknown as ToolDeps
    const run = (name: string, args: object) =>
      findTool(name, { writeEnabled: true })!.run(deps, { userId: USER }, args)

    expect(await run('aplicar_vinculos_de_estorno', {})).not.toHaveProperty('limitesDoCiclo')
    await expect(run('desfazer_importacao', { id: 'lote' })).rejects.toThrow('sintetico')
    expect(env.planning.getFlex).not.toHaveBeenCalled()

    expect(await run('aplicar_vinculos_de_estorno', { dryRun: false })).toHaveProperty(
      'limitesDoCiclo',
    )
  })
})
