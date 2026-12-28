/**
 * QA da FC2-EX-24, 2ª rodada. Dados sintéticos. Os casos `it.fails` descrevem o comportamento
 * esperado e reproduzem um defeito aberto: ao corrigir, o vitest acusa e o caso deve virar `it`.
 */
import { describe, expect, it, vi } from 'vitest'

import type { PrismaClient } from '@/generated/prisma/client'
import { findTool, type ToolDeps } from '@/server/modules/tools/registry'

import { createPrismaDismissalRepository } from '../infra/prisma-dismissal-repository'
import { dismissSuggestion, listDismissedSuggestions } from './dismiss-suggestion'
import { loanInstallment, makeDeps, monthly, series, txn } from './insight-test-helpers'
import { recurrenceHealth } from './recurrence-health'
import { recurrenceInsights } from './recurrence-insights'
import { recurrenceOverview } from './recurrence-overview'
import { suggestRecurrences } from './suggest-recurrences'

const on = (months: string[], day: string, cents: number, description?: string) =>
  months.map((month) => txn(`2026-${month}-${day}`, cents, description))
const RECENT = ['09', '10', '11']

const list = async (deps: ReturnType<typeof makeDeps>['deps']) =>
  (await suggestRecurrences('u', deps)).sugestoes

function fakeMemory() {
  const rows = new Map<string, { key: string; value: unknown }>()
  const db = {
    memory: {
      findMany: async () => [...rows.values()],
      findUnique: async ({ where }: { where: { userId_key: { key: string } } }) =>
        rows.get(where.userId_key.key) ?? null,
      create: async ({ data }: { data: { key: string; value: unknown } }) => {
        if (rows.has(data.key)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        rows.set(data.key, data)
      },
      deleteMany: async ({ where }: { where: { key: string } }) => ({
        count: rows.delete(where.key) ? 1 : 0,
      }),
    },
  } as unknown as PrismaClient
  return { rows, repo: createPrismaDismissalRepository(db) }
}

describe('QA2: dispensa', () => {
  it('a mesma dispensa em paralelo não estoura a unicidade e grava uma linha', async () => {
    const { rows, repo } = fakeMemory()
    const env = makeDeps({ txns: monthly() })
    env.deps.dismissals = repo
    const [first] = await list(env.deps)
    const call = () => dismissSuggestion('u', { chave: first!.chave }, env.deps)

    const [a, b] = await Promise.all([call(), call()])

    expect(a).toEqual(b)
    expect(rows.size).toBe(1)
    const [row] = [...rows.values()]
    const value = row!.value as { chave: string; chaves: string[]; dismissedAt: string }
    expect(Object.keys(value).sort()).toEqual(['chave', 'chaves', 'dismissedAt'])
    for (const key of [value.chave, ...value.chaves]) expect(key).toMatch(/^[0-9a-f]{32}$/)
  })

  it('valor variável: a dispensada não volta com ocorrência nova acima ou abaixo', async () => {
    const env = makeDeps({
      txns: [txn('2026-09-10', 10_000), txn('2026-10-10', 10_600), txn('2026-11-10', 11_200)],
    })
    const [first] = await list(env.deps)
    await dismissSuggestion('u', { chave: first!.chave }, env.deps)

    for (const cents of [11_400, 9_900]) {
      env.state.txns.push(txn('2026-12-10', cents))
      expect(await list(env.deps), `novo valor ${cents}`).toEqual([])
      env.state.txns.pop()
    }
  })

  /**
   * A dispensa de A (3400) vira A com 3000 no histórico importado; B (3700) passa a ter a chave
   * que era de A. A dispensa deve continuar em A, que compartilha o valor, e B aparecer.
   */
  async function reusedKey() {
    const env = makeDeps({ txns: on(RECENT, '10', 3400) })
    const [a] = await list(env.deps)
    await dismissSuggestion('u', { chave: a!.chave }, env.deps)
    env.state.txns.push(...on(['06', '07', '08'], '10', 3000), ...on(RECENT, '20', 3700))
    return { env, oldKey: a!.chave }
  }

  it('o cenário reaproveita a chave antiga na sugestão nova', async () => {
    const { env, oldKey } = await reusedKey()
    env.state.dismissals = []
    const all = await list(env.deps)
    expect(all).toHaveLength(2)
    expect(all.find((s) => s.chave === oldKey)!.valorTipicoCents).toBe(3700)
  })

  it.fails('dispensa antiga não esconde a sugestão nova que herdou a chave', async () => {
    const { env } = await reusedKey()
    expect((await list(env.deps)).map((s) => s.valorTipicoCents)).toEqual([3700])
  })
})

describe('QA2: várias assinaturas no mesmo favorecido', () => {
  it.fails('três assinaturas regulares no mesmo favorecido são sugeridas', async () => {
    const { deps } = makeDeps({
      txns: [...on(RECENT, '05', 2000), ...on(RECENT, '12', 4000), ...on(RECENT, '20', 9000)],
    })
    expect(await list(deps)).toHaveLength(3)
  })

  it.fails('duas assinaturas e uma compra avulsa por mês não somem', async () => {
    const { deps } = makeDeps({
      txns: [
        ...on(RECENT, '05', 2000),
        ...on(RECENT, '20', 9000),
        txn('2026-09-14', 31_000),
        txn('2026-10-25', 47_000),
        txn('2026-11-02', 63_000),
      ],
    })
    expect(await list(deps)).toHaveLength(2)
  })
})

describe('QA2: conta de consumo com "Fatura" no nome', () => {
  it.fails('lançamento de gasto ligado à série não a deixa sair das fixas', async () => {
    const { deps } = makeDeps({
      series: [series({ id: 'f', kind: 'BILL', name: 'Fatura SINTETICO Operadora' })],
      txns: [txn('2026-12-10', 3000, 'SINTETICO operadora', { seriesId: 'f', categoryId: 'cat' })],
    })
    expect((await recurrenceOverview('u', deps)).fixas.totalCents).toBe(3000)
  })
})

/** Cenário com todos os blocos preenchidos. */
function fullWorld() {
  return makeDeps({
    txns: [
      ...monthly(),
      ...monthly(9000, 'SINTETICO Beta'),
      ...monthly(4500, 'SINTETICO Gama'),
      txn('2026-12-02', 12_000, 'SINTETICO loja', {
        accountId: 'cartao',
        statementId: 'fat',
        installment: { purchaseId: 'c', number: 1, count: 3, description: 'SINTETICO loja' },
      }),
    ],
    series: [series({ id: 's1', amount: -9000 })],
    statements: [{ id: 'fat', dueDate: '2026-12-25', totalCents: 12_000, paidCents: 0 }],
    loanInstallments: [loanInstallment()],
    obligations: [{ loanId: 'emp', number: 1, amountDueNow: 51_000 } as never],
  })
}

const READERS = [
  'listTransactions',
  'listAccounts',
  'listCategories',
  'listMerchants',
  'listStatements',
  'listLoanInstallments',
  'listGoalAccountIds',
] as const

describe('QA2: agregador', () => {
  it('cenário completo: mesmos números dos casos de uso, cada leitura uma vez', async () => {
    const env = fullWorld()
    const [first] = await list(env.deps)
    await dismissSuggestion('u', { chave: first!.chave }, env.deps)
    const expected = {
      overview: await recurrenceOverview('u', env.deps),
      health: await recurrenceHealth('u', env.deps),
      suggestions: await suggestRecurrences('u', env.deps),
      dismissed: await listDismissedSuggestions('u', env.deps),
    }
    expect(expected.overview.totalDeGastos.totalCents).toBeGreaterThan(0)
    expect(expected.suggestions.sugestoes.length).toBeGreaterThan(0)
    expect(expected.dismissed).toHaveLength(1)

    const spies = [
      ...READERS.map((name) => vi.spyOn(env.deps.reader, name)),
      vi.spyOn(env.deps.series, 'listSeries'),
      vi.spyOn(env.deps.dismissals, 'list'),
      vi.spyOn(env.deps, 'resolveCycle'),
      vi.spyOn(env.deps, 'listDebtObligations'),
    ]
    expect(await recurrenceInsights('u', env.deps)).toEqual(expected)
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })

  it('resumo_das_recorrencias lê o histórico uma vez e devolve o total do caso de uso', async () => {
    const env = fullWorld()
    const source = await recurrenceOverview('u', env.deps)
    const spy = vi.spyOn(env.deps.reader, 'listTransactions')
    const deps = { dominios: { recorrencias: env.deps } } as unknown as ToolDeps
    const out = (await findTool('resumo_das_recorrencias', { writeEnabled: false })!.run(
      deps,
      { userId: 'u' },
      {},
    )) as { totalDeGastos: { total: number }; quantidadeDeSugestoes: number }

    expect(spy).toHaveBeenCalledTimes(1)
    expect(out.totalDeGastos.total).toBe(source.totalDeGastos.totalCents / 100)
    expect(out.quantidadeDeSugestoes).toBe(source.sugestoesCount)
  })
})
