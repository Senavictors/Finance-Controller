import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import type { PlanView } from '@/server/modules/budget'
import type { CategoryRecord } from '@/server/modules/categories'
import { analyze } from '@/server/modules/reports/domain/analyze'
import type { ReportTxn } from '@/server/modules/reports/domain/types'

import { VISOES_TOOLS, type VisoesDeps } from './visoes'

const ctx = { userId: 'sintetico-user' }
const RANGE = { from: '2030-02-01', to: '2030-02-28' }

const ref = (key: string, name: string) => ({
  id: `id-${key}`,
  key,
  name,
  icon: null,
  colorKey: null,
  nature: 'NEED' as const,
})

const txn = (date: string, amount: number, over: Partial<ReportTxn> = {}): ReportTxn => ({
  id: `sintetico-${date}-${amount}`,
  date: new Date(`${date}T12:00:00.000Z`),
  amount,
  kind: amount > 0 ? 'INCOME' : 'EXPENSE',
  status: 'CLEARED',
  description: 'sintetico-loja',
  tags: ['pix'],
  excludeFromBudget: false,
  account: { id: 'a1', name: 'sintetico-conta', type: 'CHECKING' },
  category: ref('sintetico-feira', 'sintetico-feira'),
  rootCategory: ref('sintetico-casa', 'sintetico-casa'),
  ...over,
})

const TXNS = [txn('2030-01-10', -1000), txn('2030-02-10', -1500), txn('2030-02-05', 10_000)]

const category = (id: string, over: Partial<CategoryRecord> = {}): CategoryRecord => ({
  id,
  userId: ctx.userId,
  key: id,
  name: id,
  type: 'EXPENSE',
  nature: null,
  icon: null,
  colorKey: null,
  parentId: null,
  sortOrder: 0,
  isSystem: false,
  isArchived: false,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
})

const PLAN: PlanView = {
  today: '2030-02-10',
  cycle: {
    start: '2030-02-01',
    end: '2030-02-28',
    dayIndex: 10,
    daysInCycle: 28,
    daysRemaining: 19,
  },
  income: { configured: false, totalCents: 100_000, events: [] },
  das: null,
  mei: null,
  allocation: {
    segments: [{ key: 'FIXED', cents: 120_000, pct: 100 }],
    reserveCents: -20_000,
    shortfallCents: 20_000,
    overflow: true,
  },
  series: [],
  fixedCents: 120_000,
  outstanding: [],
  debts: {
    items: [
      {
        id: 'd1',
        name: 'sintetico-divida',
        kind: 'CONSIGNADO',
        monthlyRate: 0.02,
        outstandingCents: 500_000,
        monthlyCostCents: 10_000,
        cycleInstallmentCents: 30_000,
        payoffDate: null,
        overdueCount: 0,
        overdueCents: 0,
        linkable: true,
      },
    ],
    totalOutstandingCents: 500_000,
    totalMonthlyCostCents: 10_000,
  },
  flex: null,
  livingCost: { monthlyCents: 150_000, perDayCents: 5_357, monthsCovered: 1.333333 },
  goals: [],
  accounts: [],
  categories: [],
  unavailable: ['BUDGET'],
}

function setup() {
  const deps: VisoesDeps = {
    today: () => '2030-02-10',
    getReport: vi.fn(async (_user, period) => analyze(TXNS, period)),
    listReportTxns: vi.fn(async () => TXNS),
    getPlan: vi.fn(async () => PLAN),
    listCategories: vi.fn(async () => [
      category('sintetico-casa', { nature: 'MUST', sortOrder: 1 }),
      category('sintetico-feira', { parentId: 'sintetico-casa' }),
      category('sintetico-velha', { isArchived: true, sortOrder: 2 }),
    ]),
  }
  const run = async (name: string, args: unknown) =>
    VISOES_TOOLS.find((tool) => tool.name === name)!.run(deps, ctx, args)
  return { deps, run }
}

describe('tools de visões', () => {
  it('são só leitura, com nomes únicos e schema publicável', () => {
    const names = VISOES_TOOLS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    for (const tool of VISOES_TOOLS) {
      expect(tool.write).toBe(false)
      expect(() => z.toJSONSchema(tool.schema, { io: 'input' })).not.toThrow()
    }
  })

  it('detalha a análise em reais, com subcategorias e série mensal', async () => {
    const { deps, run } = setup()
    expect(await run('analise_detalhada', RANGE)).toMatchObject({
      rendaMediaMensal: 100,
      mesTipicoDeGasto: 15,
      porFormaDePagamento: [{ chave: 'pix', total: 15, percentual: 100, lancamentos: 1 }],
      porConta: [{ nome: 'sintetico-conta', total: 15, percentual: 100 }],
      rendaPorFonte: [{ total: 100, lancamentos: 1 }],
      maioresEstabelecimentos: [{ total: 15, vezes: 1, media: 15 }],
      categorias: [
        {
          chave: 'sintetico-casa',
          total: 15,
          porMes: [{ mes: '2030-02', total: 15 }],
          subcategorias: [{ chave: 'sintetico-feira', total: 15 }],
        },
      ],
    })
    expect(deps.getReport).toHaveBeenCalledWith(ctx.userId, RANGE)
  })

  it('compara categorias com o período anterior', async () => {
    const { deps, run } = setup()
    expect(await run('relatorio_por_categoria', RANGE)).toMatchObject({
      total: 15,
      periodoAnterior: { from: '2030-01-01', to: '2030-01-31', total: 10 },
      variacaoPercentual: 50,
      categorias: [{ chave: 'sintetico-casa', total: 15, totalAnterior: 10, percentual: 100 }],
    })
    expect(deps.listReportTxns).toHaveBeenCalledWith(ctx.userId, {
      from: '2030-01-01',
      to: RANGE.to,
    })
  })

  it('rejeita data inexistente e período invertido', async () => {
    const { run } = setup()
    for (const name of ['analise_detalhada', 'relatorio_por_categoria']) {
      await expect(run(name, { from: '2030-02-30', to: '2030-03-01' })).rejects.toThrow()
      await expect(run(name, { from: '2030-03-01', to: '2030-02-01' })).rejects.toThrow(
        'não pode ser depois',
      )
    }
  })

  it('devolve o plano em reais, com o que falta quando a renda estoura', async () => {
    const { deps, run } = setup()
    expect(await run('consultar_plano', {})).toMatchObject({
      custoDeVida: { porMes: 1500, porDia: 53.57, mesesCobertosPelaReserva: 1.3 },
      alocacaoDaRenda: { estourou: true, faltaParaFechar: 200, sobra: -200 },
      dividas: { itens: [{ parcelasNoCiclo: 300 }] },
      flex: null,
      fontesIndisponiveis: ['BUDGET'],
    })
    expect(deps.getPlan).toHaveBeenCalledWith(ctx.userId, '2030-02-10')
  })

  it('lista categorias em árvore e só inclui arquivadas sob pedido', async () => {
    const { deps, run } = setup()
    expect(await run('listar_categorias', {})).toMatchObject({
      total: 2,
      categorias: [
        { chave: 'sintetico-casa', pai: null, natureza: 'MUST', ordem: 1 },
        { chave: 'sintetico-feira', pai: 'sintetico-casa', naturezaEfetiva: 'MUST' },
      ],
    })
    expect(await run('listar_categorias', { includeArchived: true })).toMatchObject({ total: 3 })
    expect(deps.listCategories).toHaveBeenCalledWith(ctx.userId)
  })
})
