/** QA da FC2-EX-23: par de mesma contraparte no mesmo dia, nas bordas. */
import { describe, expect, it } from 'vitest'

import { sameCounterparty } from '@/server/modules/reports/domain/refund-match'

import type { CreateTransactionInput } from './create-transaction'
import { day, makeLedgerEnv } from './test-helpers'

const BARE = 'SINTETICO APP LTDA'
const SENT = 'Transferência enviada pelo Pix - SINTETICO APP LTDA - SINTETICO BANCO'

function setup() {
  const env = makeLedgerEnv()
  const add = async (input: Partial<CreateTransactionInput> = {}) =>
    (
      await env.svc.createTransaction(env.ctx, {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 10_000,
        date: day('2026-09-12'),
        description: SENT,
        ...input,
      })
    ).transaction
  const back = (description = BARE, extra: Partial<CreateTransactionInput> = {}) =>
    add({ kind: 'ADJUSTMENT', description, tags: ['estorno', 'pix'], ...extra })
  const suggest = async () => (await env.svc.suggestRefundLinks(env.ctx, {})).companyPairs
  const apply = (dryRun: boolean, ...pairs: Array<[{ id: string }, { id: string }]>) =>
    env.svc.applyRefundLinks(env.ctx, {
      dryRun,
      pairs: pairs.map(([refund, expense]) => ({ refundId: refund.id, expenseId: expense.id })),
    })
  return { ...env, add, back, suggest, apply }
}

describe('QA: nome vazio, curto ou só do banco', () => {
  it.each([
    ['', ''],
    ['', 'SINTETICO APP'],
    ['Pix recebido', 'Pix enviado'],
    ['Transferência recebida - ', 'Transferência enviada pelo Pix - '],
    ['Reembolso', 'Estorno'],
    ['***', '---'],
    ['X', 'X'],
    ['LOJA', 'SINTETICO LOJA'],
    ['SINTETICO MERCADO', 'SINTETICO ME'],
  ])('"%s" não casa com "%s"', (refund, expense) => {
    expect(sameCounterparty([refund], [expense])).toBe(false)
  })

  it('descrições nulas não casam', () => {
    expect(sameCounterparty([null], [null])).toBe(false)
    expect(sameCounterparty([BARE, null], [null, 'sintetico-outro'])).toBe(false)
  })

  it.each([
    ['SINTETICO CASA', 'SINTETICO CASA LTDA ME'],
    ['SINTETICO NOME', 'SINTETICO NOME S/A'],
  ])('"%s" casa com "%s": sufixo sai só como palavra inteira', (refund, expense) => {
    expect(sameCounterparty([refund], [expense])).toBe(true)
  })
})

describe('pós-QA: contraparte mais estrita', () => {
  it.each([
    ['SINTETICO LTDA', 'SINTETICO MERCADO'],
    ['SINTETICO ME', 'SINTETICO MERCADO'],
    ['Reembolso recebido', 'Pagamento recebido'],
    ['Estorno recebido', 'SINTETICO recebido'],
    ['SINTETICO - Loja A', 'SINTETICO - Loja B'],
  ])('"%s" não casa com "%s"', (refund, expense) => {
    expect(sameCounterparty([refund], [expense])).toBe(false)
  })

  it.each([
    ['SINTETICO LTDA', 'SINTETICO'],
    ['SINTETICO APP', 'SINTETICO APP CENTRO'],
    ['Reembolso recebido pelo Pix - SINTETICO APP', 'Pix enviado - SINTETICO APP'],
    ['SINTETICO - Loja A', 'SINTETICO - loja a'],
    ['SINTETICO APP', SENT],
  ])('"%s" casa com "%s"', (refund, expense) => {
    expect(sameCounterparty([refund], [expense])).toBe(true)
  })
})

describe('QA: candidatos, disputa e gravação', () => {
  it('gasto disputado por dois reembolsos com prefixo não é sugerido a um terceiro', async () => {
    const env = setup()
    const spent = await env.add({ description: 'Pix enviado - SINTETICO APP' })
    const prefixed = 'Reembolso recebido pelo Pix - SINTETICO APP'
    await env.back(prefixed)
    await env.back(prefixed)
    const third = await env.back('SINTETICO APP')
    const result = await env.svc.suggestRefundLinks(env.ctx, {})
    expect(result.companyPairs).toEqual([])
    expect(result.doubtful.map((item) => item.reason)).toEqual([
      'gasto-disputado',
      'gasto-disputado',
    ])
    expect(result.openReimbursements.map((item) => item.refund.id)).toContain(third.id)
    expect((await env.apply(false, [third, spent])).refused).toHaveLength(1)
    expect(env.repo.allocations.size).toBe(0)
  })

  it('gasto PLANNED não é candidato e o par é recusado', async () => {
    const env = setup()
    const spent = await env.add({ status: 'PLANNED' })
    const refund = await env.back()
    expect(await env.suggest()).toEqual([])
    expect((await env.apply(false, [refund, spent])).refused).toHaveLength(1)
    expect(env.repo.allocations.size).toBe(0)
  })

  it('entre dois gastos, só o par sugerido grava; o outro é recusado', async () => {
    const env = setup()
    const spent = await env.add()
    const other = await env.add({ description: 'sintetico-outro' })
    const refund = await env.back()
    for (const dryRun of [true, false]) {
      expect((await env.apply(dryRun, [refund, other])).refused).toHaveLength(1)
    }
    expect(env.repo.allocations.size).toBe(0)
    expect((await env.apply(false, [refund, spent])).linked).toHaveLength(1)
    expect((await env.apply(false, [refund, other])).refused).toHaveLength(1)
    expect(env.repo.allocations.size).toBe(1)
    expect(env.repo.txns.get(refund.id)!.refundOfId).toBeNull()
  })

  it('dois reembolsos iguais no mesmo lote, sem sugestão, são recusados', async () => {
    const env = setup()
    const spent = await env.add()
    const [a, b] = [await env.back(), await env.back()]
    expect(await env.suggest()).toEqual([])
    const result = await env.apply(false, [a, spent], [b, spent])
    expect(result.refused).toHaveLength(2)
    expect(env.repo.allocations.size).toBe(0)
  })

  it('vincular não muda valor, data, conta nem o saldo', async () => {
    const env = setup()
    const spent = await env.add()
    const refund = await env.back()
    const snapshot = () =>
      [spent.id, refund.id].map((id) => {
        const { amount, date, accountId, kind, status } = env.repo.txns.get(id)!
        return { amount, date, accountId, kind, status }
      })
    const before = snapshot()
    const balances = structuredClone(env.repo.balances)
    await env.apply(false, [refund, spent])
    expect(snapshot()).toEqual(before)
    expect(env.repo.balances).toEqual(balances)
  })

  it('pessoa é decidida pelo texto original, mesmo com descrição editada', async () => {
    const env = setup()
    const spent = await env.add()
    const refund = await env.back()
    env.repo.txns.set(refund.id, {
      ...env.repo.txns.get(refund.id)!,
      rawDescription: `Transferência recebida pelo Pix - ${BARE}`,
    })
    expect(await env.suggest()).toEqual([])
    expect((await env.apply(false, [refund, spent])).refused).toHaveLength(1)
  })
})
