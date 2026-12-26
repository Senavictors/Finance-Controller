import { describe, expect, it, vi } from 'vitest'

import {
  getAvailable,
  getBudgetCycle,
  getFlex,
  removeBudgetLine,
  upsertBudgetCycle,
  upsertBudgetLine,
  type AvailableDeps,
  type BudgetDeps,
} from '@/server/modules/budget'
import { createInMemoryAvailableReader } from '@/server/modules/budget/infra/in-memory-available-reader'
import { createInMemoryBudgetRepository } from '@/server/modules/budget/infra/in-memory-budget-repository'
import { GoalError } from '@/server/modules/goals'
import { createInMemoryIdempotencyRepository, createRunOnce } from '@/server/modules/idempotency'
import { createSeries, listSeries, updateSeries } from '@/server/modules/recurring'
import { runDailyJob } from '@/server/modules/recurring/application/run-daily-job'
import {
  makeRecurringEnv,
  USER as RECURRING_USER,
} from '@/server/modules/recurring/application/test-helpers'

import { ToolError } from '../kit'
import { PLANEJAMENTO_TOOLS, type PlanejamentoDeps } from './planejamento'

const USER = 'sintetico-usuario'
const TODAY = '2026-10-10'

function setup(overrides: Partial<PlanejamentoDeps> = {}) {
  const { repo } = createInMemoryBudgetRepository({
    categories: [
      {
        userId: USER,
        id: 'cat-1',
        name: 'sintetico-mercado',
        parentId: null,
        icon: null,
        colorKey: null,
        isArchived: false,
      },
    ],
  })
  const budget: BudgetDeps = { repo, income: { listIncomeRules: async () => [] } }
  const available: AvailableDeps = {
    budget,
    reader: createInMemoryAvailableReader({}).reader,
    listDebtObligations: async () => [],
  }
  const unused = () => Promise.reject(new Error('não usado'))
  const deps: PlanejamentoDeps = {
    runOnce: createRunOnce(createInMemoryIdempotencyRepository()),
    today: () => TODAY,
    listAccounts: async () => [{ id: 'acc-1', name: 'sintetico-conta', isArchived: false }],
    listCategories: async () => [{ id: 'cat-1', key: 'sintetico', name: 'sintetico-mercado' }],
    listDebts: async () => [],
    getAvailable: (userId, today) => getAvailable(userId, { today }, available),
    listSeries: unused,
    createSeries: unused,
    updateSeries: unused,
    deactivateSeries: async () => ({ removed: 3 }),
    listOutstanding: unused,
    runDailyJob: unused,
    confirmPlanned: unused,
    listGoals: unused,
    createGoal: unused,
    updateGoal: unused,
    archiveGoal: unused,
    addContribution: unused,
    reorderPriorities: unused,
    convertWishToPurchase: unused,
    getBudgetCycle: (userId, today) => getBudgetCycle(userId, { today }, budget),
    getFlex: (userId, today) => getFlex(userId, { today }, budget),
    upsertBudgetCycle: (userId, input) => upsertBudgetCycle(userId, input, budget),
    upsertBudgetLine: (userId, input) => upsertBudgetLine(userId, input, budget),
    removeBudgetLine: (userId, id, today) => removeBudgetLine(userId, id, budget, today),
    ...overrides,
  }
  const call = async (name: string, args: unknown = {}) => {
    const tool = PLANEJAMENTO_TOOLS.find((t) => t.name === name)!
    return tool.run(deps, { userId: USER }, args) as Promise<Record<string, never>>
  }
  return { call }
}

const goal = {
  id: 'meta-1',
  kind: 'RESERVE' as const,
  name: 'sintetico-reserva',
  status: 'ACTIVE' as const,
  targetCents: 100_000,
  savedCents: 2_500,
  targetDate: null,
  priority: 0,
  accountId: 'acc-1',
  loanId: null,
  categoryId: null,
  notes: null,
  reached: false,
  purchased: false,
  loanMissing: false,
  progress: {
    goalId: 'meta-1',
    targetCents: 100_000,
    savedCents: 2_500,
    percent: 2.5,
    remainingCents: 97_500,
    monthlyNeededCents: null,
    etaDate: null,
    onTrack: null,
  },
}

describe('tools de planejamento', () => {
  it('marca escrita e destrutivas, sem nomes repetidos', () => {
    const names = PLANEJAMENTO_TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    expect(PLANEJAMENTO_TOOLS.filter((t) => !t.write).map((t) => t.name)).toEqual([
      'consultar_disponivel',
      'listar_recorrencias',
      'listar_previstos_pendentes',
      'listar_metas',
      'consultar_orcamento',
    ])
    expect(PLANEJAMENTO_TOOLS.filter((t) => t.destructive).map((t) => t.name)).toEqual([
      'desativar_recorrencia',
      'remover_linha_de_orcamento',
    ])
  })

  it('avisa que o Flex não foi definido e depois reflete o que foi gravado', async () => {
    const { call } = setup()
    expect(await call('consultar_disponivel')).toMatchObject({
      modo: 'Normal',
      flex: { definido: false, valor: 0 },
      aviso: expect.stringContaining('Flex ainda não foi definido'),
    })
    await call('definir_flex', { flexCents: 90_000 })
    expect(await call('consultar_disponivel')).toMatchObject({
      flex: { definido: true, valor: 900 },
      aviso: null,
    })
  })

  it('cria, lê e remove linha de orçamento pela categoria por nome', async () => {
    const { call } = setup()
    await call('salvar_linha_de_orcamento', {
      bucket: 'FLEX',
      label: 'sintetico-linha',
      category: 'Sintetico-Mercado',
      plannedCents: 30_000,
    })
    const view = (await call('consultar_orcamento')) as unknown as {
      linhas: { id: string; categoria: string; planejado: number; gasto: number }[]
    }
    expect(view.linhas).toMatchObject([
      { categoria: 'sintetico-mercado', planejado: 300, gasto: 0 },
    ])
    await call('remover_linha_de_orcamento', { id: view.linhas[0]!.id })
    expect(await call('consultar_orcamento')).toMatchObject({ linhas: [] })
    await expect(call('remover_linha_de_orcamento', { id: 'nao-existe' })).rejects.toThrow(
      new ToolError('Linha de orçamento não encontrada.'),
    )
  })

  it('resolve nomes, converte datas e traduz erro de domínio no aporte', async () => {
    const addContribution = vi.fn(async () => ({ goal, transfer: null, warnings: [] }))
    const { call } = setup({ addContribution })
    const result = await call('aportar_na_meta', {
      id: 'meta-1',
      amountCents: 2_500,
      date: '2026-10-09',
      fromAccount: ' SINTETICO-conta ',
    })
    expect(addContribution).toHaveBeenCalledWith(USER, 'meta-1', {
      amountCents: 2_500,
      date: new Date('2026-10-09T12:00:00.000Z'),
      linkTransfer: true,
      fromAccountId: 'acc-1',
    })
    expect(result).toMatchObject({ meta: { poupado: 25, conta: 'sintetico-conta' } })

    addContribution.mockRejectedValueOnce(new GoalError('GOAL_NOT_FOUND', 'Meta não encontrada.'))
    await expect(call('aportar_na_meta', { id: 'x', amountCents: 1 })).rejects.toBeInstanceOf(
      ToolError,
    )
  })

  it('não envia campos omitidos e distingue limpar de manter', async () => {
    const updateGoal = vi.fn(async () => goal)
    const { call } = setup({ updateGoal })
    await call('atualizar_meta', { id: 'meta-1', category: null })
    expect(updateGoal).toHaveBeenCalledWith(USER, 'meta-1', { categoryId: null })
  })

  it('rejeita conta desconhecida, data inexistente e erro inesperado passa adiante', async () => {
    const { call } = setup()
    const series = {
      kind: 'BILL',
      name: 'sintetico-conta-fixa',
      amountCents: 100,
      account: 'sintetico-outra',
      dayOfMonth: 5,
      startDate: TODAY,
    }
    await expect(call('criar_recorrencia', series)).rejects.toThrow(
      'Conta não encontrada: sintetico-outra.',
    )
    await expect(call('criar_recorrencia', { ...series, startDate: '2026-02-30' })).rejects.toThrow(
      'Data inexistente',
    )
    await expect(call('listar_metas')).rejects.not.toBeInstanceOf(ToolError)
    expect(await call('desativar_recorrencia', { id: 's1' })).toMatchObject({
      previstosRemovidos: 3,
    })
  })
})

describe('idempotência por clientRequestId (planejamento)', () => {
  it('repetir o aporte não soma duas vezes', async () => {
    const addContribution = vi.fn(async () => ({ goal, transfer: null, warnings: [] }))
    const { call } = setup({ addContribution: addContribution as never })
    const args = { id: 'meta-1', amountCents: 500, clientRequestId: 'sintetico-pedido-1' }
    const first = await call('aportar_na_meta', args)
    const again = await call('aportar_na_meta', args)
    expect(addContribution).toHaveBeenCalledTimes(1)
    expect(again).toEqual({ ...first, jaExistia: true })
  })
})

describe('disponível e recorrências completos', () => {
  const emptyAvailable = (): AvailableDeps => ({
    budget: {
      repo: createInMemoryBudgetRepository({}).repo,
      income: { listIncomeRules: async () => [] },
    },
    reader: createInMemoryAvailableReader({}).reader,
    listDebtObligations: async () => [],
  })

  it('consultar_disponivel traz ids, série de caixa, piso e cheque especial em reais', async () => {
    const { call } = setup({
      listAccounts: async () => [{ id: 'acc-1', name: 'sintetico-conta', isArchived: false }],
      getAvailable: async (userId, today) => {
        const base = await getAvailable(userId, { today }, emptyAvailable())
        const item = {
          id: 'sintetico-previsto',
          date: today,
          label: 'sintetico-luz',
          kind: 'OUTFLOW',
          source: 'PLANNED_TX',
          amountCents: 1_000,
          isOverdue: false,
        } as (typeof base.dueItems)[number]
        return {
          ...base,
          dueItems: [item],
          cashSeries: [{ date: today, balanceCents: 5_000, events: [item] }],
          floorCents: -20_000,
          overdraftUse: [{ accountId: 'acc-1', usedCents: 500, limitCents: 20_000 }],
        }
      },
    })
    expect(await call('consultar_disponivel')).toMatchObject({
      obrigacoes: [{ id: 'sintetico-previsto' }],
      cashSeries: [{ saldo: 50, eventos: [{ id: 'sintetico-previsto', valor: 10 }] }],
      pisoDoSaldo: -200,
      overdraftUse: [{ conta: 'sintetico-conta', usado: 5, limite: 200 }],
    })
  })

  it('recorrência leva tolerâncias e estabelecimento, e a rotina não duplica', async () => {
    const { deps: recurringDeps, ledger } = makeRecurringEnv()
    const { call } = setup({
      listAccounts: async () => [{ id: 'acc-a', name: 'sintetico-conta', isArchived: false }],
      createSeries: (_userId, input) => createSeries(RECURRING_USER, input, recurringDeps),
      updateSeries: (_userId, id, input) => updateSeries(RECURRING_USER, id, input, recurringDeps),
      listSeries: (_userId, activeOnly) =>
        listSeries(RECURRING_USER, { activeOnly }, recurringDeps),
      runDailyJob: () => runDailyJob(recurringDeps, { userId: RECURRING_USER }),
    })
    const created = await call('criar_recorrencia', {
      kind: 'BILL',
      name: 'sintetico-luz',
      amountCents: 1_000,
      account: 'sintetico-conta',
      dayOfMonth: 8,
      startDate: '2026-10-08',
      amountTolerancePct: 15,
      dayTolerance: 4,
      merchantId: 'sintetico-loja',
    })
    expect(created).toMatchObject({
      recorrencia: {
        toleranciaDeValorPct: 15,
        toleranciaDeDias: 4,
        estabelecimentoId: 'sintetico-loja',
      },
    })
    const { id } = (created as unknown as { recorrencia: { id: string } }).recorrencia
    await call('atualizar_recorrencia', { id, dayTolerance: 2, merchantId: null })
    expect(await call('listar_recorrencias')).toMatchObject({
      recorrencias: [{ toleranciaDeDias: 2, estabelecimentoId: null }],
    })
    const before = ledger.repo.txnsOf('acc-a').length
    const first = await call('executar_rotina_de_recorrencias')
    const again = await call('executar_rotina_de_recorrencias')
    expect(again).toMatchObject({ recorrencias: 1, previstosCriados: 0, falhas: 0 })
    expect(first).toMatchObject({ falhas: 0 })
    expect(ledger.repo.txnsOf('acc-a')).toHaveLength(before)
  })
})
