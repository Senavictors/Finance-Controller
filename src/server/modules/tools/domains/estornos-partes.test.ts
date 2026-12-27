import { describe, expect, it } from 'vitest'

import { toFlexTxs } from '@/server/modules/budget/domain/ledger-rows'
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
import { toReportTxn } from '@/server/modules/reports/domain/report-row'

import { findTool, type ToolDeps } from '../registry'
import type { EstornosDeps } from './estornos'

const NAMES: Record<string, string> = {
  'acc-a': 'sintetico-conta-a',
  'acc-b': 'sintetico-conta-b',
  'acc-sav': 'sintetico-conta-c',
}
const category = (id: string) => ({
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
  const charge = (amount: number, extra: Partial<CreateTransactionInput> = {}) =>
    add({ amount, ...extra })
  const pix = (amount: number, extra: Partial<CreateTransactionInput> = {}) =>
    add({
      accountId: 'acc-sav',
      kind: 'ADJUSTMENT',
      amount,
      date: day('2026-09-12'),
      description: 'sintetico-amigo',
      tags: ['estorno', 'pix'],
      ...extra,
    })
  const stored = (id: string) => env.repo.txns.get(id)!
  const parts = () =>
    [...env.repo.allocations.values()]
      .map((item) => [item.refundId, item.expenseId, item.amountCents] as const)
      .sort((a, b) => a.join().localeCompare(b.join()))

  const account = (id: string) => ({ id, name: NAMES[id] ?? id, type: 'CHECKING' })
  const categoryOf = (txn: LedgerTxn) => (txn.categoryId ? category(txn.categoryId) : null)
  // Como o leitor Prisma monta a linha, com os vínculos dos dois lados.
  const report = () => {
    const rows = [...env.repo.txns.values()]
    const allocations = [...env.repo.allocations.values()]
    const byId = new Map(rows.map((txn) => [txn.id, txn]))
    const expense = (txn: LedgerTxn) => ({
      ...txn,
      category: categoryOf(txn),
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
  const flex = () => {
    const rows = [...env.repo.txns.values()]
    const byId = new Map(rows.map((txn) => [txn.id, txn]))
    return rows.flatMap((txn) =>
      toFlexTxs({
        ...txn,
        date: txn.date.toISOString().slice(0, 10),
        status: 'CLEARED',
        refundOf: txn.refundOfId ? byId.get(txn.refundOfId)! : null,
        allocations: [...env.repo.allocations.values()]
          .filter((item) => item.refundId === txn.id)
          .map((item) => ({ ...item, expense: byId.get(item.expenseId)! })),
      }),
    )
  }
  const flexBy = (categoryId: string | null) =>
    flex()
      .filter((row) => row.kind === 'EXPENSE' && !row.excludeFromBudget)
      .filter((row) => row.categoryId === categoryId)
      .reduce((sum, row) => sum + row.amountCents, 0)

  const estornos: EstornosDeps = {
    listAccounts: async () => Object.entries(NAMES).map(([id, name]) => ({ id, name })),
    suggest: (userId, input) => env.svc.suggestRefundLinks({ userId }, input),
    apply: (userId, input) => env.svc.applyRefundLinks({ userId }, input),
    link: (userId, refundId, expenseId, amountCents) =>
      env.svc.linkRefund({ userId }, refundId, expenseId, amountCents),
    setParts: (userId, refundId, next) => env.svc.setRefundParts({ userId }, refundId, next),
    unlink: (userId, refundId, expenseId) => env.svc.unlinkRefund({ userId }, refundId, expenseId),
  }
  const deps = { listTxns: async () => report(), dominios: { estornos } } as unknown as ToolDeps
  const call = (name: string, args: unknown) =>
    findTool(name, { writeEnabled: true })!.run(deps, env.ctx, args) as Promise<
      Record<string, unknown>
    >
  const listed = async (id: string, args: object = {}) => {
    const result = await call('listar_lancamentos', { ...september, ...args })
    const items = result.lancamentos as Array<Record<string, unknown>>
    return { result, item: items.find((entry) => entry.id === id) }
  }
  return { ...env, add, charge, pix, stored, parts, report, flexBy, call, listed }
}

/** 550,00 de reembolso para 311,50 (conta A) e 238,50 (conta B), mais 10,00 sem relação. */
async function split() {
  const env = setup()
  const first = await env.charge(31_150, { categoryId: 'cat-casa' })
  const second = await env.charge(23_850, { accountId: 'acc-b', categoryId: 'cat-lazer' })
  await env.charge(1_000, { description: 'sintetico-outro' })
  const back = await env.pix(55_000)
  return { ...env, first, second, back }
}

const linkBoth = (env: Awaited<ReturnType<typeof split>>) =>
  env.call('vincular_estorno', {
    estornoId: env.back.id,
    partes: [
      { gastoId: env.first.id, valorCents: 31_150 },
      { gastoId: env.second.id, valorCents: 23_850 },
    ],
  })

describe('reembolso dividido entre gastos (FC2-EX-22)', () => {
  it('cada gasto é abatido pela sua parte, uma vez, e o reembolso não muda', async () => {
    const env = await split()
    const before = { ...env.stored(env.back.id) }
    const balances = new Map(env.repo.balances)

    expect(await linkBoth(env)).toMatchObject({ valorLigado: 550, faltaLigar: 0 })
    expect(env.stored(env.back.id)).toEqual(before)
    expect(env.repo.balances).toEqual(balances)
    expectCacheMatchesLedger(env.repo)

    const analysis = analyze(env.report(), september)
    expect(analysis.totals).toMatchObject({ income: 0, expense: 1_000, refunds: 55_000, count: 4 })
    expect(analysis.incomeBySource).toEqual([])
    expect(
      Object.fromEntries(analysis.byCategory.map((slice) => [slice.key, slice.total])),
    ).toEqual({ 'cat-casa': 0, 'cat-lazer': 0, 'sem-categoria': 1_000 })
    expect(buildCategoryBreakdown(env.report(), september, august).total).toBe(1_000)
    expect(env.flexBy('cat-casa')).toBe(0)
    expect(env.flexBy('cat-lazer')).toBe(0)
    expect(env.flexBy(null)).toBe(1_000)

    const { result, item } = await env.listed(env.back.id)
    expect(result).toMatchObject({ totalRenda: 0, totalEstornosEReembolsos: 550 })
    expect(item).toMatchObject({
      papel: 'reembolso',
      valor: 550,
      estornoDeId: env.first.id,
      gastoOriginal: { id: env.first.id },
      partes: [
        { gastoId: env.first.id, conta: 'sintetico-conta-a', valor: 311.5 },
        { gastoId: env.second.id, conta: 'sintetico-conta-b', valor: 238.5 },
      ],
      valorLigado: 550,
      faltaLigar: 0,
    })
    expect((await env.listed(env.second.id)).item).toMatchObject({
      situacaoDeEstorno: 'estornado',
      valorDevolvido: 238.5,
      valorQueFicou: 0,
      estornos: [{ id: env.back.id, valor: 238.5 }],
    })
    // Filtro por categoria soma só a parte daquela categoria.
    const lazer = await env.listed(env.back.id, { category: 'cat-lazer' })
    expect(lazer.result).toMatchObject({ soma: 0, totalEstornosEReembolsos: 238.5 })

    expect(await linkBoth(env)).toMatchObject({ jaExistia: true })
    expect(env.parts()).toHaveLength(2)
  })

  it('a sobra aparece na tool, no detalhe e na linha, e abate como reembolso sem vínculo', async () => {
    const env = await split()
    await env.call('vincular_estorno', {
      estornoId: env.back.id,
      partes: [
        { gastoId: env.first.id, valorCents: 31_150 },
        { gastoId: env.second.id, valorCents: 10_000 },
      ],
    })
    expect((await env.listed(env.back.id)).item).toMatchObject({
      valorLigado: 411.5,
      faltaLigar: 138.5,
    })
    expect(await env.svc.getRefundLinks(env.ctx, env.back.id)).toMatchObject({
      divisible: true,
      linkedCents: 41_150,
      missingCents: 13_850,
    })
    const line = toTxnLine(env.report().find((txn) => txn.id === env.back.id)!)
    expect(line).toMatchObject({ role: 'reembolso', missingCents: 13_850, amount: 55_000 })
    expect((await env.listed(env.second.id)).item).toMatchObject({
      situacaoDeEstorno: 'estornado-em-parte',
      valorDevolvido: 100,
      valorQueFicou: 138.5,
    })

    // 238,50 + 10,00 de gasto, menos 100,00 da parte e 138,50 de sobra: nada em dobro.
    const analysis = analyze(env.report(), september)
    expect(analysis.totals).toMatchObject({ income: 0, expense: 1_000, refunds: 55_000 })
    expect(env.flexBy('cat-casa')).toBe(0)
    expect(env.flexBy('cat-lazer')).toBe(13_850)
    expect(env.flexBy(null)).toBe(1_000 - 13_850)

    const open = await env.call('sugerir_vinculos_de_estorno', {})
    expect(open.reembolsosALigar).toMatchObject([
      { reembolso: { id: env.back.id }, valorLigado: 411.5, faltaLigar: 138.5 },
    ])
    expect(open.pares).toEqual([])
    const dry = await env.call('aplicar_vinculos_de_estorno', {})
    expect(dry.reembolsosALigar).toHaveLength(1)
  })

  it('recusa soma acima do reembolso e parte acima do que cabe no gasto', async () => {
    const env = await split()
    const big = await env.charge(90_000)
    await expect(
      env.call('vincular_estorno', {
        estornoId: env.back.id,
        partes: [
          { gastoId: env.first.id, valorCents: 31_150 },
          { gastoId: big.id, valorCents: 30_000 },
        ],
      }),
    ).rejects.toThrow(/Passa do valor do reembolso: faltam ligar R\$\s550,00/)
    expect(env.parts()).toEqual([])

    const other = await env.pix(20_000)
    await env.svc.linkRefund(env.ctx, other.id, env.first.id, 20_000)
    await expect(env.svc.linkRefund(env.ctx, env.back.id, env.first.id, 11_151)).rejects.toThrow(
      /ainda cabem R\$\s111,50 neste gasto e faltam ligar R\$\s550,00/,
    )
    // Sem valor, liga o máximo que cabe.
    expect(await env.svc.linkRefund(env.ctx, env.back.id, env.first.id)).toMatchObject({
      amountCents: 11_150,
      missingCents: 43_850,
      remainingCents: 0,
    })
    await expect(env.call('vincular_estorno', { estornoId: env.back.id })).rejects.toThrow(
      /gastoId ou partes/,
    )
    // Dois reembolsos no mesmo gasto, cada um com a sua parte.
    expect(await env.svc.getRefundLinks(env.ctx, env.first.id)).toMatchObject({
      situation: 'estornado',
      returnedCents: 31_150,
      refunds: [{ amount: 20_000 }, { amount: 11_150, totalCents: 55_000 }],
    })
  })

  it('estorno comum não se divide, e divide o teto com o reembolso', async () => {
    const env = await split()
    const common = await env.add({
      kind: 'ADJUSTMENT',
      amount: 20_000,
      tags: ['estorno'],
      description: 'Estorno - sintetico-loja',
    })
    for (const args of [
      { gastoId: env.first.id, valorCents: 10_000 },
      {
        partes: [
          { gastoId: env.first.id, valorCents: 10_000 },
          { gastoId: env.second.id, valorCents: 10_000 },
        ],
      },
    ]) {
      await expect(env.call('vincular_estorno', { estornoId: common.id, ...args })).rejects.toThrow(
        /só reembolso de outra pessoa pode ser dividido/,
      )
    }
    await env.svc.linkRefund(env.ctx, common.id, env.first.id)
    expect(env.stored(common.id).refundOfId).toBe(env.first.id)
    expect(env.parts()).toEqual([])
    await expect(env.svc.linkRefund(env.ctx, env.back.id, env.first.id, 11_151)).rejects.toThrow(
      /ainda cabem R\$\s111,50/,
    )
    await env.svc.linkRefund(env.ctx, env.back.id, env.first.id, 11_150)

    // E no sentido contrário: o estorno comum respeita a parte do reembolso.
    await env.svc.linkRefund(env.ctx, env.back.id, env.second.id, 10_000)
    const late = await env.add({
      accountId: 'acc-b',
      kind: 'ADJUSTMENT',
      amount: 20_000,
      tags: ['estorno'],
      description: 'Estorno - sintetico-loja',
    })
    await expect(env.svc.linkRefund(env.ctx, late.id, env.second.id)).rejects.toThrow(
      /ainda cabem R\$\s138,50/,
    )
    expect(analyze(env.report(), september).totals.income).toBe(0)
  })

  it('em lançamento e período conferidos grava só as partes; saldos comparáveis idênticos', async () => {
    const env = await split()
    const recon = createReconciliationService({
      ...env.deps,
      reconciliations: new InMemoryReconciliationRepository(env.repo),
    })
    const accounts = ['acc-a', 'acc-b', 'acc-sav']
    for (const accountId of accounts) {
      await recon.reconcileAccount(env.ctx, {
        accountId,
        asOfDate: day('2026-09-20'),
        bankBalance: 0,
        createAdjustment: true,
      })
    }
    const ids = [env.back.id, env.first.id, env.second.id]
    const snapshot = () => ({
      txns: ids.map((id) => ({ ...env.stored(id), updatedAt: null })),
      balances: accounts.map((id) => {
        const row = env.repo.balances.get(id)!
        return comparableBalance('CHECKING', {
          cleared: row.balanceCleared,
          pending: row.balancePending,
          planned: row.balancePlanned,
        })
      }),
    })
    const before = snapshot()
    expect(env.stored(env.back.id).status).toBe('RECONCILED')

    await linkBoth(env)
    expect(snapshot()).toEqual(before)
    await env.svc.linkRefund(env.ctx, env.back.id, env.first.id, 100)
    await env.svc.unlinkRefund(env.ctx, env.back.id, env.second.id)
    await env.svc.unlinkRefund(env.ctx, env.back.id)
    expect(snapshot()).toEqual(before)
    expect(env.parts()).toEqual([])
    expectCacheMatchesLedger(env.repo)
  })

  it('edita e remove uma parte; apagar gasto ou reembolso apaga as partes', async () => {
    const env = await split()
    await linkBoth(env)
    await env.svc.linkRefund(env.ctx, env.back.id, env.first.id, 20_000)
    expect(
      env
        .parts()
        .map((part) => part[2])
        .sort(),
    ).toEqual([20_000, 23_850])

    const removed = await env.call('desvincular_estorno', {
      estornoId: env.back.id,
      gastoId: env.first.id,
    })
    expect(removed).toMatchObject({ gastosDesligados: [env.first.id] })
    expect(env.parts()).toEqual([[env.back.id, env.second.id, 23_850]])

    // O gasto com parte não some em silêncio: desvincular antes.
    await expect(env.svc.deleteTransaction(env.ctx, env.second.id)).rejects.toMatchObject({
      code: 'LEDGER_INVALID_LINK',
    })
    await env.svc.unlinkRefund(env.ctx, env.back.id, env.second.id)
    await env.svc.deleteTransaction(env.ctx, env.second.id)
    expect(env.parts()).toEqual([])
    expect((await env.listed(env.back.id)).item).toMatchObject({ faltaLigar: 550 })
    expect(analyze(env.report(), september).totals).toMatchObject({
      income: 0,
      expense: 32_150 - 55_000,
    })

    await env.svc.linkRefund(env.ctx, env.back.id, env.first.id)
    await env.svc.deleteTransaction(env.ctx, env.back.id)
    expect(env.parts()).toEqual([])
    expect((await env.listed(env.first.id)).item).not.toHaveProperty('situacaoDeEstorno')
  })

  it('reembolso ligado por refundOfId na primeira etapa é lido igual e migra ao editar', async () => {
    const env = await split()
    const old = await env.pix(20_000, { refundOfId: env.first.id })
    expect((await env.listed(old.id)).item).toMatchObject({
      estornoDeId: env.first.id,
      gastoOriginal: { id: env.first.id },
      partes: [{ gastoId: env.first.id, valor: 200 }],
      faltaLigar: 0,
    })
    expect((await env.listed(env.first.id)).item).toMatchObject({ valorDevolvido: 200 })
    expect(env.flexBy('cat-casa')).toBe(11_150)

    // Repetir o que já está ligado não migra.
    expect(await env.svc.linkRefund(env.ctx, old.id, env.first.id)).toMatchObject({
      alreadyLinked: true,
    })
    expect(env.stored(old.id).refundOfId).toBe(env.first.id)

    await env.svc.linkRefund(env.ctx, old.id, env.first.id, 5_000)
    expect(env.stored(old.id).refundOfId).toBeNull()
    expect(env.parts()).toEqual([[old.id, env.first.id, 5_000]])
    expect(env.flexBy('cat-casa')).toBe(26_150)
  })

  it('não deixa o valor do gasto ou do reembolso ficar abaixo do ligado', async () => {
    const env = await split()
    await linkBoth(env)
    const edit = (id: string, amount: number) => env.svc.updateTransaction(env.ctx, id, { amount })
    await expect(edit(env.first.id, 31_000)).rejects.toThrow(/tem R\$\s311,50 ligados/)
    await expect(edit(env.back.id, 54_000)).rejects.toThrow(/tem R\$\s550,00 ligados/)
    await edit(env.first.id, 40_000)
    await env.svc.linkRefund(env.ctx, env.back.id, env.first.id, 10_000)
    await edit(env.first.id, 10_000)
    expectCacheMatchesLedger(env.repo)
  })

  it('gasto fora do orçamento: o reembolso continua na lista e não entra nos totais', async () => {
    const env = setup()
    const expense = await env.charge(5_000, { excludeFromBudget: true })
    const back = await env.pix(5_000)
    await env.svc.linkRefund(env.ctx, back.id, expense.id)
    const { result, item } = await env.listed(back.id)
    expect(item).toBeDefined()
    expect(item).not.toHaveProperty('foraDoOrcamento')
    expect(result).toMatchObject({ soma: 0, totalEstornosEReembolsos: 0 })
    expect(analyze(env.report(), september).totals).toMatchObject({ expense: 0, refunds: 0 })
    expect(env.flexBy(null)).toBe(0)
  })

  it('resume a situação de vários gastos de uma vez', async () => {
    const env = await split()
    await linkBoth(env)
    const summaries = await env.svc.summarizeRefunds(env.ctx, [env.first, env.second, env.back])
    expect([...summaries.keys()]).toEqual([env.first.id, env.second.id])
    expect(summaries.get(env.first.id)).toMatchObject({
      situation: 'estornado',
      returnedCents: 31_150,
    })
  })
})
