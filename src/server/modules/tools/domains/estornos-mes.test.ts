/**
 * Em que mês o abatimento cai (FC2-EX-22): gasto em outubro, devolução em novembro. Vincular
 * nunca muda outubro nem a fatura; em novembro muda só a categoria, que passa a ser a do gasto.
 */
import { describe, expect, it } from 'vitest'

import { computeFlex } from '@/server/modules/budget/domain/flex'
import { toFlexTxs } from '@/server/modules/budget/domain/ledger-rows'
import type { CreateTransactionInput, LedgerTxn } from '@/server/modules/ledger'
import { day, makeLedgerEnv } from '@/server/modules/ledger/testing'
import { analyze } from '@/server/modules/reports/domain/analyze'
import { buildCategoryBreakdown } from '@/server/modules/reports/domain/by-category'
import { buildCashflow } from '@/server/modules/reports/domain/cashflow'
import { buildNatureSplit } from '@/server/modules/reports/domain/nature-split'
import { toReportTxn } from '@/server/modules/reports/domain/report-row'

import { findTool, type ToolDeps } from '../registry'

const OCTOBER = { from: '2026-10-01', to: '2026-10-31' }
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' }
type Period = typeof OCTOBER

const CATEGORY = {
  id: 'cat-x',
  key: 'cat-x',
  name: 'sintetico-categoria',
  icon: null,
  colorKey: null,
  nature: 'WANT' as const,
  parent: null,
}

async function setup() {
  const env = makeLedgerEnv()
  const add = async (input: Partial<CreateTransactionInput>) =>
    (
      await env.svc.createTransaction(env.ctx, {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 20_000,
        date: day('2026-10-20'),
        description: 'sintetico-loja',
        ...input,
      })
    ).transaction
  const first = await add({ categoryId: 'cat-x' })
  const second = await add({ categoryId: 'cat-x', description: 'sintetico-corrida' })
  const onCard = await add({ accountId: 'acc-card', categoryId: 'cat-x' })
  const back = await add({
    kind: 'ADJUSTMENT',
    date: day('2026-11-05'),
    description: 'Estorno - sintetico-loja',
    tags: ['estorno'],
  })
  const part = await add({
    accountId: 'acc-sav',
    kind: 'ADJUSTMENT',
    amount: 8_000,
    date: day('2026-11-10'),
    description: 'sintetico-amigo',
    tags: ['estorno', 'pix'],
  })
  const cardBack = await add({
    accountId: 'acc-card',
    kind: 'INCOME',
    date: day('2026-11-05'),
    description: 'Estorno - sintetico-loja',
    tags: ['estorno'],
  })

  const accountOf = (id: string) => ({
    id,
    name: id,
    type: id === 'acc-card' ? 'CREDIT_CARD' : 'CHECKING',
  })
  const full = (txn: LedgerTxn) => ({
    ...txn,
    category: txn.categoryId ? CATEGORY : null,
    account: accountOf(txn.accountId),
  })
  const inPeriod = (txn: { date: Date }, period: Period) => {
    const at = txn.date.toISOString().slice(0, 10)
    return at >= period.from && at <= period.to
  }
  const report = (period: Period) => {
    const rows = [...env.repo.txns.values()]
    const allocations = [...env.repo.allocations.values()]
    const byId = new Map(rows.map((txn) => [txn.id, txn]))
    return rows
      .filter((txn) => inPeriod(txn, period))
      .map((txn) =>
        toReportTxn({
          ...full(txn),
          refundOf: txn.refundOfId ? full(byId.get(txn.refundOfId)!) : null,
          refundAllocations: allocations
            .filter((item) => item.refundId === txn.id)
            .map((item) => ({ ...item, expense: full(byId.get(item.expenseId)!) })),
          refunds: rows.filter((item) => item.refundOfId === txn.id).map(full),
          expenseAllocations: allocations
            .filter((item) => item.expenseId === txn.id)
            .map((item) => ({ ...item, refund: full(byId.get(item.refundId)!) })),
        }),
      )
  }
  const flex = (period: Period) => {
    const rows = [...env.repo.txns.values()]
    const byId = new Map(rows.map((txn) => [txn.id, txn]))
    const result = computeFlex({
      today: period.to,
      cycle: { start: period.from, end: period.to },
      flexCents: 100_000,
      flexCategoryIds: ['cat-x'],
      watchlists: [],
      transactions: rows
        .filter((txn) => inPeriod(txn, period))
        .flatMap((txn) =>
          toFlexTxs({
            ...txn,
            date: txn.date.toISOString().slice(0, 10),
            status: 'CLEARED',
            accountType: accountOf(txn.accountId).type as 'CHECKING',
            refundOf: txn.refundOfId ? byId.get(txn.refundOfId)! : null,
            allocations: [...env.repo.allocations.values()]
              .filter((item) => item.refundId === txn.id)
              .map((item) => ({ ...item, expense: byId.get(item.expenseId)! })),
          }),
        ),
    })
    return {
      total: result.spentCents,
      byCategory: Object.fromEntries(
        result.byCategory.map((item) => [item.categoryId ?? 'sem', item.spentCents]),
      ),
    }
  }

  /** Todos os totais de um mês. */
  const totals = async (period: Period) => {
    const txns = report(period)
    const analysis = analyze(txns, period)
    const deps = { listTxns: async () => txns } as unknown as ToolDeps
    const listed = (await findTool('listar_lancamentos', { writeEnabled: false })!.run(
      deps,
      env.ctx,
      period,
    )) as Record<string, unknown>
    const cash = buildCashflow(txns, period).totals
    return {
      // Total por categoria e a categoria em que ele cai.
      flex: flex(period),
      categoryReport: buildCategoryBreakdown(txns, period, period).total,
      categoryReportLines: buildCategoryBreakdown(txns, period, period).lines.map((line) => [
        line.key,
        line.total,
      ]),
      nature: buildNatureSplit(txns, period).total,
      // Análise, resumo financeiro, Lançamentos e Hoje usam os mesmos totais de `analyze`.
      expense: analysis.totals.expense,
      income: analysis.totals.income,
      refunds: analysis.totals.refunds,
      listed: [listed.soma, listed.totalRenda, listed.totalEstornosEReembolsos],
      cash: { inflow: cash.inflow, outflow: cash.outflow, refunds: cash.refunds },
    }
  }

  const link = async () => {
    await env.svc.linkRefund(env.ctx, back.id, first.id)
    await env.svc.linkRefund(env.ctx, part.id, second.id)
    await env.svc.linkRefund(env.ctx, cardBack.id, onCard.id)
  }
  return { ...env, totals, link }
}

describe('mês do abatimento: gasto em outubro, devolução em novembro (FC2-EX-22)', () => {
  it('outubro não muda ao vincular em nenhum total', async () => {
    const env = await setup()
    const before = await env.totals(OCTOBER)
    await env.link()
    expect(await env.totals(OCTOBER)).toEqual(before)
    expect(before).toMatchObject({
      flex: { total: 60_000, byCategory: { 'cat-x': 60_000 } },
      categoryReport: 60_000,
      nature: 60_000,
      expense: 60_000,
      income: 0,
      refunds: 0,
      listed: [-600, 0, 0],
      // A compra no cartão só pesa no caixa quando a fatura é paga.
      cash: { inflow: 0, outflow: 40_000, refunds: 0 },
    })
  })

  it('o abatimento fica em novembro; a categoria passa à do gasto', async () => {
    const env = await setup()
    const amounts = {
      categoryReport: -48_000,
      nature: -48_000,
      expense: -48_000,
      income: 0,
      refunds: 48_000,
      listed: [480, 0, 480],
      cash: { inflow: 28_000, outflow: 0, refunds: 28_000 },
    }
    expect(await env.totals(NOVEMBER)).toMatchObject({
      ...amounts,
      // O estorno no cartão sem vínculo abate os relatórios, mas ainda não o Flex.
      flex: { total: -28_000, byCategory: { sem: -28_000 } },
      categoryReportLines: [['sem-categoria', -48_000]],
    })
    await env.link()
    expect(await env.totals(NOVEMBER)).toMatchObject({
      ...amounts,
      flex: { total: -48_000, byCategory: { 'cat-x': -48_000 } },
      categoryReportLines: [['cat-x', -48_000]],
    })
  })

  it('fatura, limite e saldo não mudam: vincular grava só o vínculo', async () => {
    const env = await setup()
    const stored = () => [...env.repo.txns.values()].map((txn) => ({ ...txn, refundOfId: null }))
    const before = stored()
    const balances = new Map(env.repo.balances)
    await env.link()
    expect(stored()).toEqual(before)
    expect(env.repo.balances).toEqual(balances)
  })
})
