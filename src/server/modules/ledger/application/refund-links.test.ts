import { describe, expect, it } from 'vitest'

import type { CreateTransactionInput } from './create-transaction'
import { createReconciliationService } from './reconciliation-service'
import { InMemoryReconciliationRepository } from '../infra/in-memory-reconciliation-repository'
import { comparableBalance } from '../domain/reconciliation'
import {
  OTHER_USER,
  cachedBuckets,
  day,
  expectCacheMatchesLedger,
  makeLedgerEnv,
} from './test-helpers'

function setup() {
  const env = makeLedgerEnv()
  const add = async (input: Partial<CreateTransactionInput> & { date?: Date }) =>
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
  const charge = (date = '2026-09-10', extra: Partial<CreateTransactionInput> = {}) =>
    add({ date: day(date), ...extra })
  const refund = (date = '2026-09-10', extra: Partial<CreateTransactionInput> = {}) =>
    add({
      kind: 'ADJUSTMENT',
      date: day(date),
      description: 'Estorno - sintetico-loja',
      tags: ['estorno'],
      ...extra,
    })
  const pix = (amount: number, extra: Partial<CreateTransactionInput> = {}) =>
    refund('2026-09-12', {
      amount,
      description: 'sintetico-amigo',
      tags: ['estorno', 'pix'],
      ...extra,
    })
  const pairsOf = async () =>
    (await env.svc.suggestRefundLinks(env.ctx)).pairs.map((p) => [p.refund.id, p.expense.id])
  const apply = (dryRun: boolean) => env.svc.applyRefundLinks(env.ctx, { dryRun })
  const linkOf = (id: string) => env.repo.txns.get(id)!.refundOfId
  return { ...env, add, charge, refund, pix, pairsOf, apply, linkOf }
}

const INVALID = { code: 'LEDGER_INVALID_LINK' }

describe('rotina de pares (FC2-EX-22)', () => {
  it('cobrança e estorno no mesmo dia: simula sem gravar, grava e não repete', async () => {
    const env = setup()
    const expense = await env.charge()
    const back = await env.refund()
    const dry = await env.apply(true)
    expect(dry.linked).toHaveLength(1)
    expect(env.linkOf(back.id)).toBeNull()

    expect((await env.apply(false)).linked.map((p) => [p.refund.id, p.expense.id])).toEqual([
      [back.id, expense.id],
    ])
    expect(env.linkOf(back.id)).toBe(expense.id)
    expect(await env.apply(false)).toMatchObject({ linked: [], refused: [] })
  })

  it('duas cobranças iguais com dois estornos ligam um a um', async () => {
    const env = setup()
    const [a, b] = [await env.charge(), await env.charge()]
    const [x, y] = [await env.refund(), await env.refund()]
    await env.apply(false)
    expect(new Set([env.linkOf(x.id), env.linkOf(y.id)])).toEqual(new Set([a.id, b.id]))
  })

  it('duas cobranças iguais e um estorno: dúvida, o dono escolhe', async () => {
    const env = setup()
    const [a, b] = [await env.charge(), await env.charge()]
    const back = await env.refund()
    const found = await env.svc.suggestRefundLinks(env.ctx)
    expect(found.pairs).toEqual([])
    expect(found.doubtful).toHaveLength(1)
    expect(found.doubtful[0]).toMatchObject({ reason: 'varias-cobrancas', refund: { id: back.id } })
    expect(found.doubtful[0]!.candidates.map((c) => c.id).sort()).toEqual([a.id, b.id].sort())

    const chosen = await env.svc.applyRefundLinks(env.ctx, {
      dryRun: false,
      pairs: [{ refundId: back.id, expenseId: b.id }],
    })
    expect(chosen.linked).toHaveLength(1)
    expect(env.linkOf(back.id)).toBe(b.id)
  })

  it('estorno parcial e estorno sem par ficam em semPar; o parcial liga à mão', async () => {
    const env = setup()
    const expense = await env.charge()
    const partial = await env.refund('2026-09-11', { amount: 2000 })
    const found = await env.svc.suggestRefundLinks(env.ctx)
    expect(found.pairs).toEqual([])
    expect(found.unpaired.map((line) => line.id)).toEqual([partial.id])

    await env.svc.linkRefund(env.ctx, partial.id, expense.id)
    expect(await env.svc.getRefundLinks(env.ctx, expense.id)).toMatchObject({
      situation: 'estornado-em-parte',
      returnedCents: 2000,
      remainingCents: 3000,
    })
  })

  it('não casa outra conta, gasto posterior, mais de 10 dias nem reembolso', async () => {
    const env = setup()
    await env.charge('2026-09-01')
    await env.refund('2026-09-12')
    await env.refund('2026-08-31')
    await env.charge('2026-09-10', { accountId: 'acc-b' })
    await env.pix(5000)
    expect(await env.pairsOf()).toEqual([])
  })

  it('descrição diferente só é listada', async () => {
    const env = setup()
    const expense = await env.charge('2026-09-10', { description: 'sintetico-outra' })
    await env.refund()
    const found = await env.svc.suggestRefundLinks(env.ctx)
    expect(found.pairs).toEqual([])
    expect(found.doubtful[0]).toMatchObject({
      reason: 'descricao-diferente',
      candidates: [{ id: expense.id }],
    })
  })

  it('a rotina nunca liga reembolso, nem informado', async () => {
    const env = setup()
    const expense = await env.charge()
    const back = await env.pix(5000)
    const result = await env.svc.applyRefundLinks(env.ctx, {
      dryRun: false,
      pairs: [{ refundId: back.id, expenseId: expense.id }],
    })
    expect(result.linked).toEqual([])
    expect(result.refused[0]!.message).toContain('Reembolso')
    expect(env.linkOf(back.id)).toBeNull()
  })

  it('a simulação recusa o que passaria do valor do gasto', async () => {
    const env = setup()
    const expense = await env.charge()
    const [x, y] = [await env.refund(), await env.refund()]
    const result = await env.svc.applyRefundLinks(env.ctx, {
      dryRun: true,
      pairs: [x, y].map((t) => ({ refundId: t.id, expenseId: expense.id })),
    })
    expect(result.linked).toHaveLength(1)
    expect(result.refused).toHaveLength(1)
  })
})

describe('vínculo manual (FC2-EX-22)', () => {
  it('dois reembolsos por Pix no mesmo gasto, de outra conta, sem passar do valor', async () => {
    const env = setup()
    const expense = await env.charge('2026-09-10', { accountId: 'acc-card' })
    const [first, second] = [await env.pix(2000), await env.pix(2500)]
    await env.svc.linkRefund(env.ctx, first.id, expense.id)
    await env.svc.linkRefund(env.ctx, second.id, expense.id)
    expect(await env.svc.getRefundLinks(env.ctx, expense.id)).toMatchObject({
      situation: 'estornado-em-parte',
      returnedCents: 4500,
      refunds: [{ role: 'reembolso' }, { role: 'reembolso' }],
    })
    const third = await env.pix(1000)
    await expect(env.svc.linkRefund(env.ctx, third.id, expense.id, 1000)).rejects.toThrow(
      /ainda cabem R\$\s5,00/,
    )
    expect(await env.svc.linkRefund(env.ctx, first.id, expense.id)).toMatchObject({
      alreadyLinked: true,
    })
  })

  it('recusa conta diferente no estorno comum, renda, alvo que não é gasto e dono errado', async () => {
    const env = setup()
    const expense = await env.charge()
    const other = await env.charge('2026-09-10', { accountId: 'acc-b' })
    const back = await env.refund()
    const salary = await env.add({ kind: 'INCOME', description: 'sintetico-salario' })
    const refused = (refundId: string, expenseId: string) =>
      expect(env.svc.linkRefund(env.ctx, refundId, expenseId)).rejects.toMatchObject(INVALID)
    await refused(back.id, other.id)
    await refused(salary.id, expense.id)
    await refused(back.id, salary.id)
    await refused(back.id, back.id)
    await expect(
      env.svc.linkRefund({ userId: OTHER_USER }, back.id, expense.id),
    ).rejects.toMatchObject({ code: 'LEDGER_TXN_NOT_FOUND' })

    await env.svc.linkRefund(env.ctx, back.id, expense.id)
    const second = await env.charge()
    await refused(back.id, second.id)
    expect(await env.svc.unlinkRefund(env.ctx, back.id)).toMatchObject({ expenseId: expense.id })
    await env.svc.linkRefund(env.ctx, back.id, second.id)
    expect(env.linkOf(back.id)).toBe(second.id)
  })

  it('tarifa e juros também aceitam estorno', async () => {
    const env = setup()
    for (const kind of ['FEE', 'INTEREST'] as const) {
      const expense = await env.add({ kind })
      await env.svc.linkRefund(env.ctx, (await env.refund()).id, expense.id)
    }
  })

  it('lista só gastos com espaço: estorno na própria conta, reembolso em qualquer', async () => {
    const env = setup()
    const own = await env.charge()
    const other = await env.charge('2026-09-09', { accountId: 'acc-b' })
    const small = await env.charge('2026-09-08', { amount: 100 })
    const back = await env.refund()
    const fromFriend = await env.pix(5000)
    const ids = async (id: string) =>
      (await env.svc.listRefundTargets(env.ctx, id)).map((line) => line.id)
    expect(await ids(back.id)).toEqual([own.id])
    // Reembolso pode ser dividido: basta caber uma parte.
    expect(await ids(fromFriend.id)).toEqual([own.id, other.id, small.id])
  })

  it('em lançamento e período conferidos grava só o vínculo; saldo comparável idêntico', async () => {
    const env = setup()
    const recon = createReconciliationService({
      ...env.deps,
      reconciliations: new InMemoryReconciliationRepository(env.repo),
    })
    const expense = await env.charge()
    const back = await env.refund()
    await recon.reconcileAccount(env.ctx, {
      accountId: 'acc-a',
      asOfDate: day('2026-09-20'),
      bankBalance: 0,
      createAdjustment: true,
    })
    // Tudo menos o próprio vínculo e o carimbo de edição.
    const frozen = () => ({ ...env.repo.txns.get(back.id)!, refundOfId: null, updatedAt: null })
    const before = frozen()
    expect(before.status).toBe('RECONCILED')
    const balance = comparableBalance('CHECKING', cachedBuckets(env.repo, 'acc-a'))

    await env.svc.linkRefund(env.ctx, back.id, expense.id)
    expect(env.linkOf(back.id)).toBe(expense.id)
    expect(frozen()).toEqual(before)
    expect(comparableBalance('CHECKING', cachedBuckets(env.repo, 'acc-a'))).toBe(balance)
    await env.svc.unlinkRefund(env.ctx, back.id)
    expect(frozen()).toEqual(before)
    expectCacheMatchesLedger(env.repo)
  })
})
