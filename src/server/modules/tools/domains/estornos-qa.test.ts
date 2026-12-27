/**
 * Cenários adversariais do QA (FC2-EX-22): conservação dos totais num livro com tudo misturado,
 * saldo parado, tetos, exclusão e rotina de pares. Só dados sintéticos.
 */
import { describe, expect, it } from 'vitest'

import { toFlexTxs } from '@/server/modules/budget/domain/ledger-rows'
import type { UndoImportDeps } from '@/server/modules/imports/application/ports'
import { undoImportBatch } from '@/server/modules/imports/application/undo-batch'
import {
  comparableBalance,
  createReconciliationService,
  type CreateTransactionInput,
  type LedgerTxn,
} from '@/server/modules/ledger'
import {
  InMemoryReconciliationRepository,
  day,
  expectCacheMatchesLedger,
  makeLedgerEnv,
} from '@/server/modules/ledger/testing'
import { analyze, toTxnLine } from '@/server/modules/reports/domain/analyze'
import { buildCategoryBreakdown } from '@/server/modules/reports/domain/by-category'
import { buildCashflow } from '@/server/modules/reports/domain/cashflow'
import { buildNatureSplit } from '@/server/modules/reports/domain/nature-split'
import { toReportTxn } from '@/server/modules/reports/domain/report-row'

const ref = (id: string) => ({
  id,
  key: id,
  name: id,
  icon: null,
  colorKey: null,
  nature: null,
  parent: null,
})
const september = { from: '2026-09-01', to: '2026-09-30' }
const august = { from: '2026-08-01', to: '2026-08-31' }

function setup() {
  const env = makeLedgerEnv()
  const add = async (input: Partial<CreateTransactionInput>) =>
    (
      await env.svc.createTransaction(env.ctx, {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 5000,
        date: day('2026-09-10'),
        description: 'sintetico-loja',
        ...input,
      })
    ).transaction
  const back = (amount: number, extra: Partial<CreateTransactionInput> = {}) =>
    add({ kind: 'ADJUSTMENT', amount, tags: ['estorno'], ...extra })
  const pix = (amount: number) =>
    add({
      accountId: 'acc-sav',
      kind: 'ADJUSTMENT',
      amount,
      date: day('2026-09-12'),
      description: 'sintetico-amigo',
      tags: ['estorno', 'pix'],
    })
  const account = (id: string) => ({ id, name: id, type: env.repo.accounts.get(id)!.type })
  const report = () => {
    const rows = [...env.repo.txns.values()]
    const allocations = [...env.repo.allocations.values()]
    const byId = new Map(rows.map((txn) => [txn.id, txn]))
    const expense = (txn: LedgerTxn) => ({
      ...txn,
      category: txn.categoryId ? ref(txn.categoryId) : null,
      account: account(txn.accountId),
    })
    const refundRow = (txn: LedgerTxn) => ({ ...txn, account: account(txn.accountId) })
    return rows.map((txn) =>
      toReportTxn({
        ...expense(txn),
        refundOf: txn.refundOfId ? expense(byId.get(txn.refundOfId)!) : null,
        refundAllocations: allocations
          .filter((item) => item.refundId === txn.id)
          .map((item) => ({ ...item, expense: expense(byId.get(item.expenseId)!) })),
        refunds: rows.filter((item) => item.refundOfId === txn.id).map(refundRow),
        expenseAllocations: allocations
          .filter((item) => item.expenseId === txn.id)
          .map((item) => ({ ...item, refund: refundRow(byId.get(item.refundId)!) })),
      }),
    )
  }
  const flexTotal = () => {
    const rows = [...env.repo.txns.values()]
    const byId = new Map(rows.map((txn) => [txn.id, txn]))
    return rows
      .flatMap((txn) =>
        toFlexTxs({
          ...txn,
          accountType: account(txn.accountId).type,
          date: txn.date.toISOString().slice(0, 10),
          status: 'CLEARED',
          refundOf: txn.refundOfId ? byId.get(txn.refundOfId)! : null,
          allocations: [...env.repo.allocations.values()]
            .filter((item) => item.refundId === txn.id)
            .map((item) => ({ ...item, expense: byId.get(item.expenseId)! })),
        }),
      )
      .filter((row) => row.kind === 'EXPENSE' && !row.excludeFromBudget)
      .reduce((sum, row) => sum + row.amountCents, 0)
  }
  /** Tudo o que não pode mudar quando só o vínculo muda. */
  const totals = () => {
    const analysis = analyze(report(), september)
    return {
      income: analysis.totals.income,
      expense: analysis.totals.expense,
      refunds: analysis.totals.refunds,
      count: analysis.totals.count,
      categorySum: analysis.byCategory.reduce((sum, slice) => sum + slice.total, 0),
      breakdown: buildCategoryBreakdown(report(), september, august).total,
      nature: buildNatureSplit(report(), september).total,
      cashflow: buildCashflow(report(), september).totals,
      flex: flexTotal(),
    }
  }
  const balances = () =>
    ['acc-a', 'acc-b', 'acc-sav', 'acc-card'].map((id) => ({ ...env.repo.balances.get(id) }))
  return { ...env, add, back, pix, report, totals, balances, flexTotal }
}

/** Livro com renda, gastos, estornos de todo tipo e créditos que não são estorno. */
async function book() {
  const env = setup()
  await env.add({ kind: 'INCOME', amount: 500_000, description: 'sintetico-salario' })
  const home = await env.add({ amount: 31_150, categoryId: 'cat-casa' })
  const fun = await env.add({ accountId: 'acc-b', amount: 23_850, categoryId: 'cat-lazer' })
  const food = await env.add({ amount: 9_000, categoryId: 'cat-comida' })
  const cardBuy = await env.add({ accountId: 'acc-card', amount: 7_000, categoryId: 'cat-roupa' })
  const imported = await env.back(9_000)
  const cardRefund = await env.add({
    accountId: 'acc-card',
    kind: 'INCOME',
    amount: 2_000,
    description: 'sintetico-loja',
    refundOfId: cardBuy.id,
  })
  const shared = await env.pix(60_000)
  // Crédito de pagamento de fatura gravado fora do par: nem renda, nem estorno.
  await env.add({
    accountId: 'acc-card',
    kind: 'INCOME',
    amount: 4_000,
    description: 'Pagamento recebido',
  })
  return { ...env, home, fun, food, cardBuy, imported, cardRefund, shared }
}

const EXPENSES = 31_150 + 23_850 + 9_000 + 7_000
const RETURNS = 9_000 + 2_000 + 60_000

describe('conservação dos totais (QA FC2-EX-22)', () => {
  it('renda sem estorno e gasto líquido abatido uma vez, antes e depois de vincular', async () => {
    const env = await book()
    const expected = {
      income: 500_000,
      expense: EXPENSES - RETURNS,
      refunds: RETURNS,
      categorySum: EXPENSES - RETURNS,
      breakdown: EXPENSES - RETURNS,
      nature: EXPENSES - RETURNS,
      flex: EXPENSES - RETURNS,
    }
    const before = env.totals()
    expect(before).toMatchObject(expected)
    const balances = env.balances()

    await env.svc.linkRefund(env.ctx, env.imported.id, env.food.id)
    expect(env.totals()).toEqual(before)

    await env.svc.setRefundParts(env.ctx, env.shared.id, [
      { expenseId: env.home.id, amountCents: 31_150 },
      { expenseId: env.fun.id, amountCents: 23_850 },
    ])
    expect(env.totals()).toEqual(before)
    await env.svc.linkRefund(env.ctx, env.shared.id, env.home.id, 20_000)
    expect(env.totals()).toEqual(before)
    await env.svc.unlinkRefund(env.ctx, env.shared.id, env.fun.id)
    expect(env.totals()).toEqual(before)
    await env.svc.unlinkRefund(env.ctx, env.shared.id)
    await env.svc.unlinkRefund(env.ctx, env.imported.id)
    expect(env.totals()).toEqual(before)

    expect(env.balances()).toEqual(balances)
    expectCacheMatchesLedger(env.repo)
    const lines = env.report().map(toTxnLine)
    expect(lines.filter((line) => line.income).map((line) => line.amount)).toEqual([500_000])
  })

  it('em período conferido liga e divide sem liberação e o saldo comparável não muda', async () => {
    const env = await book()
    const recon = createReconciliationService({
      ...env.deps,
      reconciliations: new InMemoryReconciliationRepository(env.repo),
    })
    for (const accountId of ['acc-a', 'acc-b', 'acc-sav']) {
      await recon.reconcileAccount(env.ctx, {
        accountId,
        asOfDate: day('2026-09-30'),
        bankBalance: 0,
        createAdjustment: true,
      })
    }
    const comparable = () =>
      ['acc-a', 'acc-b', 'acc-sav'].map((id) =>
        comparableBalance(env.repo.accounts.get(id)!.type, {
          cleared: env.repo.balances.get(id)!.balanceCleared,
          pending: env.repo.balances.get(id)!.balancePending,
          planned: env.repo.balances.get(id)!.balancePlanned,
        }),
      )
    const before = comparable()
    const frozen = () =>
      [env.home, env.fun, env.shared, env.imported, env.food].map(({ id }) => {
        const { amount, date, accountId, kind, status } = env.repo.txns.get(id)!
        return { amount, date, accountId, kind, status }
      })
    const rows = frozen()

    await env.svc.linkRefund(env.ctx, env.imported.id, env.food.id)
    await env.svc.setRefundParts(env.ctx, env.shared.id, [
      { expenseId: env.home.id, amountCents: 31_150 },
      { expenseId: env.fun.id, amountCents: 23_850 },
    ])
    await env.svc.unlinkRefund(env.ctx, env.shared.id, env.home.id)

    expect(comparable()).toEqual(before)
    expect(frozen()).toEqual(rows)
  })
})

describe('tetos, edição e exclusão (QA FC2-EX-22)', () => {
  const INVALID = { code: 'LEDGER_INVALID_LINK' }

  it('o teto soma refundOf e partes, e o valor não encolhe abaixo do ligado', async () => {
    const env = setup()
    const expense = await env.add({ amount: 10_000 })
    const common = await env.back(4_000)
    const shared = await env.pix(9_000)
    await env.svc.linkRefund(env.ctx, common.id, expense.id)
    await expect(env.svc.linkRefund(env.ctx, shared.id, expense.id, 6_001)).rejects.toMatchObject(
      INVALID,
    )
    await env.svc.linkRefund(env.ctx, shared.id, expense.id, 6_000)

    const edit = (id: string, amount: number) => env.svc.updateTransaction(env.ctx, id, { amount })
    await expect(edit(expense.id, 9_999)).rejects.toMatchObject(INVALID)
    await expect(edit(shared.id, 5_999)).rejects.toMatchObject(INVALID)
    await edit(shared.id, 6_000)
    await edit(expense.id, 10_000)
    expectCacheMatchesLedger(env.repo)
  })

  it('excluir o gasto ligado é recusado; excluir o reembolso apaga as partes', async () => {
    const env = setup()
    const a = await env.add({ amount: 10_000, categoryId: 'cat-casa' })
    const b = await env.add({ amount: 8_000, categoryId: 'cat-lazer' })
    const shared = await env.pix(15_000)
    const parts = [
      { expenseId: a.id, amountCents: 10_000 },
      { expenseId: b.id, amountCents: 5_000 },
    ]
    await env.svc.setRefundParts(env.ctx, shared.id, parts)

    await expect(env.svc.deleteTransaction(env.ctx, a.id)).rejects.toMatchObject({
      ...INVALID,
      message: expect.stringContaining('sintetico-amigo'),
    })
    expect(env.repo.allocations.size).toBe(2)
    await env.svc.unlinkRefund(env.ctx, shared.id, a.id)
    await env.svc.deleteTransaction(env.ctx, a.id)
    expect([...env.repo.allocations.values()].map((item) => item.expenseId)).toEqual([b.id])
    expect(env.totals()).toMatchObject({ income: 0, expense: 8_000 - 15_000, flex: -7_000 })
    expect((await env.svc.getRefundLinks(env.ctx, shared.id)).missingCents).toBe(10_000)

    await env.svc.deleteTransaction(env.ctx, shared.id)
    expect(env.repo.allocations.size).toBe(0)
    expect(env.totals()).toMatchObject({ income: 0, expense: 8_000, flex: 8_000 })
  })
})

describe('achados da revisão (FC2-EX-22)', () => {
  const INVALID = { code: 'LEDGER_INVALID_LINK' }
  type Env = ReturnType<typeof setup>

  /** Os três leitores por categoria (só as com valor) e os totais do mês. */
  const views = (env: Env) => {
    const flex: Record<string, number> = {}
    const rows = [...env.repo.txns.values()]
    const byId = new Map(rows.map((txn) => [txn.id, txn]))
    for (const txn of rows) {
      const lines = toFlexTxs({
        ...txn,
        accountType: env.repo.accounts.get(txn.accountId)!.type,
        date: txn.date.toISOString().slice(0, 10),
        status: 'CLEARED',
        refundOf: txn.refundOfId ? byId.get(txn.refundOfId)! : null,
        allocations: [...env.repo.allocations.values()]
          .filter((item) => item.refundId === txn.id)
          .map((item) => ({ ...item, expense: byId.get(item.expenseId)! })),
      })
      for (const line of lines) {
        if (line.kind !== 'EXPENSE' || line.excludeFromBudget) continue
        const key = line.categoryId ?? 'sem-categoria'
        flex[key] = (flex[key] ?? 0) + line.amountCents
      }
    }
    const nonZero = (entries: Array<[string, number]>) =>
      Object.fromEntries(entries.filter(([, value]) => value !== 0))
    const analysis = analyze(env.report(), september)
    return {
      flex: nonZero(Object.entries(flex)),
      report: nonZero(
        buildCategoryBreakdown(env.report(), september, august).lines.map((line) => [
          line.key,
          line.total,
        ]),
      ),
      analysis: nonZero(analysis.byCategory.map((slice) => [slice.key, slice.total])),
      total: analysis.totals.expense,
    }
  }
  const all = (env: Env, expected: Record<string, number>) => {
    const found = views(env)
    expect(found.flex).toEqual(expected)
    expect(found.report).toEqual(expected)
    expect(found.analysis).toEqual(expected)
  }
  const lineOf = (env: Env, id: string) => env.report().find((txn) => txn.id === id)!

  async function divided(amount: number) {
    const env = setup()
    const home = await env.add({ amount: 31_150, categoryId: 'cat-casa' })
    const fun = await env.add({ amount: 23_850, categoryId: 'cat-lazer' })
    const shared = await env.pix(amount)
    await env.svc.updateTransaction(env.ctx, shared.id, { categoryId: 'cat-transporte' })
    await env.svc.setRefundParts(env.ctx, shared.id, [
      { expenseId: home.id, amountCents: 31_150 },
      { expenseId: fun.id, amountCents: 23_850 },
    ])
    return { env, shared }
  }

  it('A1: a parte ligada abate na categoria do gasto, não na do reembolso', async () => {
    const { env, shared } = await divided(55_000)
    all(env, {})
    expect(views(env).total).toBe(0)
    // O lançamento continua mostrando a própria categoria, e o dado não muda.
    expect(lineOf(env, shared.id).category?.key).toBe('cat-transporte')
    expect(env.repo.txns.get(shared.id)!.categoryId).toBe('cat-transporte')
  })

  it('A1: a sobra fica na categoria do reembolso', async () => {
    const { env } = await divided(68_850)
    all(env, { 'cat-transporte': -13_850 })
  })

  it('A1: estorno comum com categoria própria abate na do gasto', async () => {
    const env = setup()
    const expense = await env.add({ amount: 8_000, categoryId: 'cat-casa' })
    const common = await env.back(8_000, { categoryId: 'cat-transporte' })
    await env.svc.linkRefund(env.ctx, common.id, expense.id)
    all(env, {})
    expect(lineOf(env, common.id).category?.key).toBe('cat-transporte')
  })

  it('A2: estorno ligado não cresce além do gasto', async () => {
    const env = setup()
    const expense = await env.add({ amount: 5_000 })
    const common = await env.back(5_000)
    await env.svc.linkRefund(env.ctx, common.id, expense.id)
    const edit = (amount: number) => env.svc.updateTransaction(env.ctx, common.id, { amount })
    await expect(edit(50_000)).rejects.toMatchObject({
      ...INVALID,
      message: expect.stringContaining('50,00'),
    })
    await edit(4_000)
    await edit(5_000)
    expectCacheMatchesLedger(env.repo)
  })

  it('A3: sem as tags o vínculo segue valendo; mudar o tipo pede para desvincular', async () => {
    const env = setup()
    const expense = await env.add({ amount: 8_000, categoryId: 'cat-casa' })
    const shared = await env.pix(8_000)
    await env.svc.linkRefund(env.ctx, shared.id, expense.id)
    await env.svc.updateTransaction(env.ctx, shared.id, { tags: [] })
    all(env, {})
    expect((await env.svc.getRefundLinks(env.ctx, shared.id)).role).toBe('estorno')
    expect((await env.svc.getRefundLinks(env.ctx, expense.id)).situation).toBe('estornado')
    await expect(
      env.svc.updateTransaction(env.ctx, shared.id, { kind: 'EXPENSE' }),
    ).rejects.toMatchObject(INVALID)
    await env.svc.unlinkRefund(env.ctx, shared.id)
    await env.svc.updateTransaction(env.ctx, shared.id, { kind: 'EXPENSE' })
  })

  it('A4: estorno de tarifa zera a tarifa nos três e não mexe no resto', async () => {
    const env = setup()
    await env.add({ amount: 10_000, categoryId: 'cat-casa' })
    const fee = await env.add({ kind: 'FEE', amount: 3_000, categoryId: 'cat-tarifas' })
    const common = await env.back(3_000)
    await env.svc.linkRefund(env.ctx, common.id, fee.id)
    all(env, { 'cat-casa': 10_000 })
    expect(buildNatureSplit(env.report(), september).total).toBe(10_000)
  })

  it('A5: a sobra de entrada INCOME dividida abate igual em relatórios e Flex', async () => {
    const env = setup()
    const expense = await env.add({ amount: 8_000, categoryId: 'cat-casa' })
    const shared = await env.add({
      accountId: 'acc-sav',
      kind: 'INCOME',
      amount: 10_000,
      tags: ['estorno', 'pix'],
    })
    await env.svc.linkRefund(env.ctx, shared.id, expense.id)
    all(env, { 'sem-categoria': -2_000 })
    await env.svc.updateTransaction(env.ctx, shared.id, { tags: [] })
    all(env, { 'sem-categoria': -2_000 })
  })

  it('A6: INCOME com estorno e pix é reembolso sem vínculo; sem tags é renda', async () => {
    const env = setup()
    const tagged = await env.add({ kind: 'INCOME', amount: 4_000, tags: ['estorno', 'pix'] })
    const plain = await env.add({ kind: 'INCOME', amount: 7_000 })
    const lines = env.report().map(toTxnLine)
    expect(lines.find((line) => line.id === tagged.id)).toMatchObject({
      role: 'reembolso',
      income: false,
    })
    expect(lines.find((line) => line.id === plain.id)).toMatchObject({ role: null, income: true })
    expect(analyze(env.report(), september).totals.income).toBe(7_000)
    all(env, { 'sem-categoria': -4_000 })
  })

  it('A7: a simulação recusa o gasto previsto, como a gravação', async () => {
    const env = setup()
    const planned = await env.add({ status: 'PLANNED' })
    const common = await env.back(5_000)
    const pairs = [{ refundId: common.id, expenseId: planned.id }]
    const simulated = await env.svc.applyRefundLinks(env.ctx, { dryRun: true, pairs })
    const saved = await env.svc.applyRefundLinks(env.ctx, { dryRun: false, pairs })
    expect(simulated.linked).toEqual([])
    expect(simulated.refused).toEqual(saved.refused)
    expect((await env.svc.suggestRefundLinks(env.ctx)).pairs).toEqual([])
  })

  /** Histórico em cima do ledger em memória, como o leitor Prisma monta. */
  const history = (env: Env, ids: readonly string[]) =>
    ({
      ledger: env.svc,
      history: {
        findBatch: async () => ({
          id: 'sintetico-lote',
          status: 'PROCESSED',
          createdAt: new Date(0),
          mergeLog: [],
        }),
        listTransactions: async () =>
          ids
            .map((id) => env.repo.txns.get(id)!)
            .map((txn) => ({
              ...txn,
              hasDependents: false,
              refundIds: [...env.repo.allocations.values()]
                .filter((item) => item.expenseId === txn.id)
                .map((item) => item.refundId),
            })),
        markUndone: async () => {},
      },
    }) as unknown as UndoImportDeps

  async function imported() {
    const env = setup()
    const expense = await env.add({ amount: 8_000, categoryId: 'cat-casa', source: 'IMPORT' })
    const shared = await env.add({
      accountId: 'acc-sav',
      kind: 'ADJUSTMENT',
      amount: 8_000,
      tags: ['estorno', 'pix'],
      source: 'IMPORT',
    })
    await env.svc.linkRefund(env.ctx, shared.id, expense.id)
    return { env, expense, shared }
  }
  const undo = (env: Env, ids: readonly string[]) =>
    undoImportBatch(history(env, ids), env.ctx.userId, { batchId: 'sintetico-lote' })

  it('A8: desfazer o lote do reembolso remove as partes e os totais voltam', async () => {
    const { env, shared } = await imported()
    const result = await undo(env, [shared.id])
    expect(result).toMatchObject({ kept: [], removed: [{ transactionId: shared.id }] })
    expect(env.repo.allocations.size).toBe(0)
    all(env, { 'cat-casa': 8_000 })
  })

  it('A8: desfazer o lote do gasto mantém o item ligado a reembolso de fora', async () => {
    const { env, expense } = await imported()
    const result = await undo(env, [expense.id])
    expect(result).toMatchObject({
      removed: [],
      kept: [{ transactionId: expense.id, reason: 'HAS_DEPENDENTS' }],
    })
    expect(result.kept[0]!.message).toContain('reembolso')
    expect(env.repo.allocations.size).toBe(1)
  })

  it('A8: lote com o gasto e o reembolso sai inteiro', async () => {
    const { env, expense, shared } = await imported()
    const result = await undo(env, [expense.id, shared.id])
    expect(result.kept).toEqual([])
    expect(env.repo.txns.size).toBe(0)
  })

  it('extra: reembolso de empresa ligado em parte segue em aberto com o que falta', async () => {
    const env = setup()
    const expense = await env.add({ amount: 3_000 })
    const company = await env.add({
      accountId: 'acc-sav',
      kind: 'ADJUSTMENT',
      amount: 5_000,
      tags: ['estorno', 'pix'],
      description: 'Reembolso recebido pelo Pix - sintetico-empresa',
    })
    await env.svc.linkRefund(env.ctx, company.id, expense.id)
    expect((await env.svc.suggestRefundLinks(env.ctx)).openReimbursements).toMatchObject([
      { origin: 'empresa', refund: { id: company.id }, missingCents: 2_000 },
    ])
  })
})

describe('rotina de pares (QA FC2-EX-22)', () => {
  const linkedIds = (env: ReturnType<typeof setup>) =>
    [...env.repo.txns.values()].flatMap((txn) => (txn.refundOfId ? [txn.refundOfId] : []))

  it('N cobranças iguais e N estornos ligam um a um; repetir não muda nada', async () => {
    const env = setup()
    const charges = [await env.add({}), await env.add({}), await env.add({})]
    for (let i = 0; i < 3; i += 1) await env.back(5_000)

    expect((await env.svc.applyRefundLinks(env.ctx, { dryRun: true })).linked).toHaveLength(3)
    expect(linkedIds(env)).toEqual([])
    await env.svc.applyRefundLinks(env.ctx, { dryRun: false })
    expect(linkedIds(env).sort()).toEqual(charges.map((txn) => txn.id).sort())
    const again = await env.svc.applyRefundLinks(env.ctx, { dryRun: false })
    expect(again).toMatchObject({ linked: [], refused: [] })
  })

  it('mais cobranças que estornos é dúvida e nada é gravado', async () => {
    const env = setup()
    await env.add({})
    await env.add({})
    await env.back(5_000)
    const found = await env.svc.suggestRefundLinks(env.ctx)
    expect(found.pairs).toEqual([])
    expect(found.doubtful).toMatchObject([{ reason: 'varias-cobrancas' }])
    await env.svc.applyRefundLinks(env.ctx, { dryRun: false })
    expect(linkedIds(env)).toEqual([])
  })

  it.each([
    ['2026-09-11', 1],
    ['2026-09-20', 1],
    ['2026-09-21', 0],
    ['2026-09-09', 0],
  ])('cobrança em 10/09 e estorno em %s geram %i par(es)', async (date, pairs) => {
    const env = setup()
    await env.add({})
    await env.back(5_000, { date: day(date) })
    expect((await env.svc.suggestRefundLinks(env.ctx)).pairs).toHaveLength(pairs)
  })

  it('descrição diferente é dúvida, reembolso nunca entra e par inválido é recusado', async () => {
    const env = setup()
    const expense = await env.add({ description: 'sintetico-padaria' })
    const odd = await env.back(5_000, { description: 'sintetico-oficina' })
    const shared = await env.pix(5_000)
    const found = await env.svc.suggestRefundLinks(env.ctx)
    expect(found.pairs).toEqual([])
    expect(found.doubtful).toMatchObject([{ reason: 'descricao-diferente' }])

    for (const dryRun of [true, false]) {
      const result = await env.svc.applyRefundLinks(env.ctx, {
        dryRun,
        pairs: [
          { refundId: shared.id, expenseId: expense.id },
          { refundId: odd.id, expenseId: 'sintetico-inexistente' },
          { refundId: expense.id, expenseId: odd.id },
        ],
      })
      expect(result.linked).toEqual([])
      expect(result.refused).toHaveLength(3)
    }
    expect(env.repo.allocations.size).toBe(0)
    expect(linkedIds(env)).toEqual([])
  })
})
