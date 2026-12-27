import { describe, expect, it } from 'vitest'

import { toReportTxn } from '@/server/modules/reports/domain/report-row'
import { day, makeLedgerEnv } from '@/server/modules/ledger/testing'
import type { CreateTransactionInput } from '@/server/modules/ledger'

import { findTool, type ToolDeps } from '../registry'
import type { EstornosDeps } from './estornos'

async function setup() {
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
  const expense = await add({})
  const back = await add({
    kind: 'ADJUSTMENT',
    description: 'Estorno - sintetico-loja',
    tags: ['estorno'],
  })
  const salary = await add({ kind: 'INCOME', amount: 100_000, description: 'sintetico-renda' })

  const estornos: EstornosDeps = {
    listAccounts: async () => [{ id: 'acc-a', name: 'sintetico-conta' }],
    suggest: (userId, input) => env.svc.suggestRefundLinks({ userId }, input),
    apply: (userId, input) => env.svc.applyRefundLinks({ userId }, input),
    link: (userId, refundId, expenseId, amountCents) =>
      env.svc.linkRefund({ userId }, refundId, expenseId, amountCents),
    setParts: (userId, refundId, parts) => env.svc.setRefundParts({ userId }, refundId, parts),
    unlink: (userId, refundId, expenseId) => env.svc.unlinkRefund({ userId }, refundId, expenseId),
  }
  // Como o leitor de relatórios monta: cada linha com o gasto ligado e os estornos dela.
  const listTxns = async () => {
    const rows = [...env.repo.txns.values()]
    const account = { id: 'acc-a', name: 'sintetico-conta', type: 'CHECKING' }
    return rows.map((txn) => {
      const original = rows.find((other) => other.id === txn.refundOfId)
      return toReportTxn({
        ...txn,
        account,
        category: null,
        refundOf: original ? { ...original, category: null } : null,
        refunds: rows
          .filter((other) => other.refundOfId === txn.id)
          .map((other) => ({ ...other, account })),
      })
    })
  }
  const deps = { listTxns, dominios: { estornos } } as unknown as ToolDeps
  const call = (name: string, args: unknown) =>
    findTool(name, { writeEnabled: true })!.run(deps, env.ctx, args) as Promise<
      Record<string, never>
    >
  return { env, call, expense, back, salary }
}

const period = { from: '2026-09-01', to: '2026-09-30' }
const byId = (result: Record<string, unknown>) =>
  new Map((result.lancamentos as Array<{ id: string }>).map((item) => [item.id, item]))

describe('tools de estorno (FC2-EX-22)', () => {
  it('leitura e escrita publicadas com o tipo certo', () => {
    for (const [name, write] of [
      ['sugerir_vinculos_de_estorno', false],
      ['aplicar_vinculos_de_estorno', true],
      ['vincular_estorno', true],
      ['desvincular_estorno', true],
    ] as const) {
      expect(findTool(name, { writeEnabled: true })!.write).toBe(write)
    }
  })

  it('simula por padrão, grava com dryRun false e listar passa a mostrar o vínculo', async () => {
    const { call, env, expense, back, salary } = await setup()
    await expect(
      call('sugerir_vinculos_de_estorno', { account: 'sintetico-conta' }),
    ).resolves.toMatchObject({
      pares: [{ estorno: { id: back.id, valor: 50 }, gasto: { id: expense.id, valor: -50 } }],
      duvidosos: [],
      semPar: [],
    })
    await expect(call('aplicar_vinculos_de_estorno', {})).resolves.toMatchObject({
      dryRun: true,
      seriamLigados: [{ estorno: { id: back.id } }],
    })
    expect(env.repo.txns.get(back.id)!.refundOfId).toBeNull()
    await call('aplicar_vinculos_de_estorno', { dryRun: false })
    expect(env.repo.txns.get(back.id)!.refundOfId).toBe(expense.id)

    const listed = await call('listar_lancamentos', period)
    expect(listed).toMatchObject({
      total: 3,
      totalRenda: 1000,
      totalEstornosEReembolsos: 50,
    })
    const rows = byId(listed)
    expect(rows.get(back.id)).toMatchObject({
      papel: 'estorno',
      estornoDeId: expense.id,
      gastoOriginal: { id: expense.id, data: '2026-09-10', valor: -50 },
    })
    expect(rows.get(expense.id)).toMatchObject({
      situacaoDeEstorno: 'estornado',
      valorDevolvido: 50,
      valorQueFicou: 0,
      estornos: [{ id: back.id, valor: 50, papel: 'estorno' }],
    })
    expect(rows.get(salary.id)).not.toHaveProperty('papel')

    const onlyIncome = await call('listar_lancamentos', { ...period, tipoDeEntrada: 'renda' })
    expect([...byId(onlyIncome).keys()]).toEqual([salary.id])
    const onlyRefunds = await call('listar_lancamentos', {
      ...period,
      tipoDeEntrada: 'estornos-e-reembolsos',
    })
    expect([...byId(onlyRefunds).keys()]).toEqual([back.id])
  })

  it('vincula, desvincula e devolve erro em português', async () => {
    const { call, expense, back, salary } = await setup()
    await expect(
      call('vincular_estorno', { estornoId: back.id, gastoId: expense.id }),
    ).resolves.toMatchObject({ ok: true, jaExistia: false, aindaCabeNoGasto: 0 })
    await expect(
      call('vincular_estorno', { estornoId: salary.id, gastoId: expense.id }),
    ).rejects.toMatchObject({ name: 'ToolError' })
    await expect(call('desvincular_estorno', { estornoId: back.id })).resolves.toMatchObject({
      gastoIdAnterior: expense.id,
    })
    await expect(call('sugerir_vinculos_de_estorno', { account: 'sintetico-x' })).rejects.toThrow(
      'Conta não encontrada',
    )
  })
})

describe('tools: reembolso sem prefixo (FC2-EX-23)', () => {
  it('sugere em reembolsosDeEmpresa e não grava sem pares', async () => {
    const { call, env } = await setup()
    const add = async (input: Partial<CreateTransactionInput>) =>
      (
        await env.svc.createTransaction(env.ctx, {
          accountId: 'acc-a',
          kind: 'EXPENSE',
          amount: 7000,
          date: day('2026-09-10'),
          description: 'Pix enviado - SINTETICO APP LTDA',
          ...input,
        })
      ).transaction
    const spent = await add({})
    const back = await add({
      kind: 'ADJUSTMENT',
      description: 'SINTETICO APP LTDA',
      tags: ['estorno', 'pix'],
    })
    const suggestion = {
      reembolso: { id: back.id },
      gasto: { id: spent.id },
      motivo: 'mesma-contraparte-mesmo-dia',
    }
    await expect(call('sugerir_vinculos_de_estorno', {})).resolves.toMatchObject({
      reembolsosDeEmpresa: [suggestion],
    })
    await expect(call('aplicar_vinculos_de_estorno', { dryRun: false })).resolves.toMatchObject({
      recusados: [],
    })
    expect(env.repo.allocations.size).toBe(0)

    await expect(
      call('aplicar_vinculos_de_estorno', {
        dryRun: false,
        pares: [{ estornoId: back.id, gastoId: spent.id }],
      }),
    ).resolves.toMatchObject({ ligados: [{ estorno: { id: back.id } }], recusados: [] })
    expect(env.repo.allocations.size).toBe(1)
  })
})
