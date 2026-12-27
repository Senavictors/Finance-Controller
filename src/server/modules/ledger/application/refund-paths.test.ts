/** Um só caminho de vínculo e devolução de empresa por Pix (FC2-EX-22). */
import { describe, expect, it } from 'vitest'

import { pixOrigin } from '@/server/modules/reports/domain/refund'

import { InMemoryReconciliationRepository } from '../infra/in-memory-reconciliation-repository'
import type { CreateTransactionInput } from './create-transaction'
import { linkedCentsOf } from './refund-linked'
import { createReconciliationService } from './reconciliation-service'
import { day, makeLedgerEnv } from './test-helpers'

const COMPANY = 'Reembolso recebido pelo Pix - SINTETICOAPP LTDA'
const PERSON = 'Transferência recebida pelo Pix - sintetico-amigo'

function setup() {
  const env = makeLedgerEnv()
  const add = async (input: Partial<CreateTransactionInput>) =>
    (
      await env.svc.createTransaction(env.ctx, {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 10_000,
        date: day('2026-09-10'),
        description: 'sintetico-corrida',
        ...input,
      })
    ).transaction
  const common = (amount: number) =>
    add({ kind: 'ADJUSTMENT', amount, description: 'Estorno', tags: ['estorno'] })
  const pix = (
    amount: number,
    description = COMPANY,
    extra: Partial<CreateTransactionInput> = {},
  ) =>
    add({
      kind: 'ADJUSTMENT',
      amount,
      date: day('2026-09-12'),
      description,
      tags: ['estorno', 'pix'],
      ...extra,
    })
  const stored = (id: string) => env.repo.txns.get(id)!
  const partsOf = (refundId: string) =>
    [...env.repo.allocations.values()]
      .filter((item) => item.refundId === refundId)
      .map((item) => [item.expenseId, item.amountCents])
  const relink = (id: string, refundOfId: string) =>
    env.svc.setTransactionLinks(env.ctx, id, { refundOfId })
  const suggest = (input = {}) => env.svc.suggestRefundLinks(env.ctx, input)
  const apply = (dryRun: boolean, pairs?: Array<{ refundId: string; expenseId: string }>) =>
    env.svc.applyRefundLinks(env.ctx, { dryRun, ...(pairs ? { pairs } : {}) })
  return { ...env, add, common, pix, stored, partsOf, relink, suggest, apply }
}

const INVALID = { code: 'LEDGER_INVALID_LINK' }

describe('nunca refundOfId e partes juntos', () => {
  it('a gravação recusa refundOfId em quem já tem partes (importação, casamento, conversão)', async () => {
    const env = setup()
    const [a, b] = [await env.add({}), await env.add({})]
    const back = await env.pix(4_000)
    await env.svc.linkRefund(env.ctx, back.id, a.id)
    await expect(env.relink(back.id, b.id)).rejects.toMatchObject(INVALID)
    await expect(
      env.svc.runInTransaction(env.ctx, (uow) =>
        uow.setTransactionLinks(back.id, { refundOfId: b.id }),
      ),
    ).rejects.toMatchObject(INVALID)
    expect(env.stored(back.id).refundOfId).toBeNull()
  })

  it.each(['linkRefund', 'setRefundParts'] as const)(
    '%s troca o vínculo antigo por partes na mesma transação',
    async (path) => {
      const env = setup()
      const [a, b] = [await env.add({}), await env.add({})]
      const back = await env.pix(10_000)
      await env.relink(back.id, a.id)
      if (path === 'linkRefund') {
        await env.svc.unlinkRefund(env.ctx, back.id)
        await env.relink(back.id, a.id)
        await env.svc.linkRefund(env.ctx, back.id, a.id, 6_000)
      } else {
        await env.svc.setRefundParts(env.ctx, back.id, [
          { expenseId: a.id, amountCents: 6_000 },
          { expenseId: b.id, amountCents: 4_000 },
        ])
      }
      expect(env.stored(back.id).refundOfId).toBeNull()
      expect(env.partsOf(back.id)).toContainEqual([a.id, 6_000])
    },
  )

  it('se os dois existirem, vale só a parte: o gasto é abatido uma vez', async () => {
    const env = setup()
    const expense = await env.add({})
    const back = await env.pix(4_000)
    await env.svc.linkRefund(env.ctx, back.id, expense.id)
    env.repo.txns.set(back.id, { ...env.stored(back.id), refundOfId: expense.id })

    expect(await env.svc.getRefundLinks(env.ctx, expense.id)).toMatchObject({
      returnedCents: 4_000,
      remainingCents: 6_000,
      refunds: [{ id: back.id, amount: 4_000 }],
    })
    expect(await linkedCentsOf(env.repo, env.ctx.userId, expense)).toBe(4_000)
  })

  it('a rotina recusa quem já tem partes e não grava refundOfId', async () => {
    const env = setup()
    const [a, b] = [await env.add({}), await env.add({})]
    const back = await env.pix(10_000)
    await env.svc.linkRefund(env.ctx, back.id, a.id)
    const result = await env.apply(false, [{ refundId: back.id, expenseId: b.id }])
    expect(result.linked).toEqual([])
    expect(result.refused).toHaveLength(1)
    expect(env.stored(back.id).refundOfId).toBeNull()
  })

  it('teto soma os dois tipos: 40,00 de estorno comum deixam 60,00 para o reembolso', async () => {
    const env = setup()
    const expense = await env.add({})
    await env.svc.linkRefund(env.ctx, (await env.common(4_000)).id, expense.id)
    const back = await env.pix(10_000)
    await expect(env.svc.linkRefund(env.ctx, back.id, expense.id, 6_001)).rejects.toMatchObject(
      INVALID,
    )
    expect(await env.svc.linkRefund(env.ctx, back.id, expense.id)).toMatchObject({
      amountCents: 6_000,
    })
  })

  it('e o inverso: 60,00 de reembolso deixam 40,00 para o estorno comum', async () => {
    const env = setup()
    const expense = await env.add({})
    await env.svc.linkRefund(env.ctx, (await env.pix(6_000)).id, expense.id)
    const tooBig = await env.common(4_001)
    await expect(env.svc.linkRefund(env.ctx, tooBig.id, expense.id)).rejects.toMatchObject(INVALID)
    const fits = await env.common(4_000)
    expect(await env.svc.linkRefund(env.ctx, fits.id, expense.id)).toMatchObject({
      remainingCents: 0,
    })
  })
})

describe('devolução de empresa por Pix', () => {
  it('só o começo do texto original decide', () => {
    const origin = (rawDescription: string | null, description = 'x') =>
      pixOrigin({ rawDescription, description })
    expect(origin('  REEMBOLSO   recebido pelo PIX - sintetico')).toBe('empresa')
    expect(origin('Transferencia Recebida pelo Pix: sintetico')).toBe('pessoa')
    expect(origin(null, COMPANY)).toBe('empresa')
    expect(origin('sintetico Ltda', COMPANY)).toBe('indefinido')
    expect(origin('Pix - Reembolso recebido pelo Pix')).toBe('indefinido')
  })

  it('um candidato, em outra conta, vira sugestão que só grava em pares, como parte', async () => {
    const env = setup()
    const expense = await env.add({ accountId: 'acc-card' })
    const back = await env.pix(10_000)
    const found = await env.suggest({ accountId: 'acc-a' })
    expect(found.companyPairs).toMatchObject([
      { refund: { id: back.id }, expense: { id: expense.id }, reason: 'unico-gasto-do-valor' },
    ])
    expect(found.openReimbursements).toMatchObject([{ origin: 'empresa' }])

    expect(await env.apply(false)).toMatchObject({ linked: [], refused: [] })
    expect(env.partsOf(back.id)).toEqual([])

    const pairs = [{ refundId: back.id, expenseId: expense.id }]
    expect((await env.apply(true, pairs)).linked).toHaveLength(1)
    expect(env.partsOf(back.id)).toEqual([])
    expect((await env.apply(false, pairs)).linked).toHaveLength(1)
    expect(env.partsOf(back.id)).toEqual([[expense.id, 10_000]])
    expect(env.stored(back.id).refundOfId).toBeNull()
    expect(await env.apply(false, pairs)).toMatchObject({ linked: [], refused: [] })
  })

  it('dois gastos de mesmo valor: duvidoso; o nome da empresa só desempata', async () => {
    const env = setup()
    const [a, b] = [await env.add({}), await env.add({})]
    const back = await env.pix(10_000)
    const found = await env.suggest()
    expect(found.companyPairs).toEqual([])
    expect(found.doubtful).toMatchObject([{ refund: { id: back.id }, reason: 'varios-gastos' }])
    expect(found.doubtful[0]!.candidates.map((c) => c.id).sort()).toEqual([a.id, b.id].sort())

    const named = await env.add({ description: 'Sinteticoapp *viagem' })
    expect((await env.suggest()).companyPairs).toMatchObject([
      { expense: { id: named.id }, reason: 'nome-da-empresa' },
    ])
  })

  it('dois reembolsos para um gasto só: nenhum é sugerido', async () => {
    const env = setup()
    await env.add({})
    await env.pix(10_000)
    await env.pix(10_000)
    const found = await env.suggest()
    expect(found.companyPairs).toEqual([])
    expect(found.doubtful.map((item) => item.reason)).toEqual([
      'gasto-disputado',
      'gasto-disputado',
    ])
  })

  it('sem gasto de mesmo valor até 10 dias antes: semPar', async () => {
    const env = setup()
    await env.add({ amount: 10_001 })
    await env.add({ date: day('2026-09-01') })
    await env.add({ date: day('2026-09-13') })
    const back = await env.pix(10_000)
    const found = await env.suggest()
    expect(found.companyPairs).toEqual([])
    expect(found.unpaired.map((line) => line.id)).toEqual([back.id])
  })

  it.each([
    [PERSON, 'pessoa'],
    ['sintetico App Ltda', 'indefinido'],
  ])('"%s" só é listado, e a rotina recusa mesmo com pares', async (description, origin) => {
    const env = setup()
    const expense = await env.add({})
    const back = await env.pix(10_000, description)
    const found = await env.suggest()
    expect([found.companyPairs, found.doubtful, found.unpaired]).toEqual([[], [], []])
    expect(found.openReimbursements).toMatchObject([{ origin, refund: { id: back.id } }])
    const result = await env.apply(false, [{ refundId: back.id, expenseId: expense.id }])
    expect(result.refused).toHaveLength(1)
    expect(env.partsOf(back.id)).toEqual([])
  })

  it('vale a descrição original, mesmo com a atual renomeada', async () => {
    const env = setup()
    await env.add({})
    await env.pix(10_000, 'sintetico-renomeado', { rawDescription: COMPANY })
    expect((await env.suggest()).companyPairs).toHaveLength(1)
  })

  it('em lançamento conferido grava só o vínculo', async () => {
    const env = setup()
    const expense = await env.add({})
    const back = await env.pix(10_000)
    const conference = createReconciliationService({
      ...env.deps,
      reconciliations: new InMemoryReconciliationRepository(env.repo),
    })
    await conference.reconcileAccount(env.ctx, {
      accountId: 'acc-a',
      asOfDate: day('2026-09-20'),
      bankBalance: 0,
      createAdjustment: true,
    })
    // Tudo menos o carimbo de edição.
    const frozen = () => ({ ...env.stored(back.id), updatedAt: null })
    const before = frozen()
    expect(before.status).toBe('RECONCILED')
    await env.apply(false, [{ refundId: back.id, expenseId: expense.id }])
    expect(frozen()).toEqual(before)
    expect(env.partsOf(back.id)).toEqual([[expense.id, 10_000]])
  })
})

describe('reembolso sem prefixo: mesma contraparte no mesmo dia (FC2-EX-23)', () => {
  const BARE = 'SINTETICO APP LTDA'
  const SENT = 'Transferência enviada pelo Pix - SINTETICO APP LTDA - SINTETICO BANCO'
  const sameDay = { date: day('2026-09-12') }

  async function scene(expense: Partial<CreateTransactionInput> = {}, refund = BARE) {
    const env = setup()
    const spent = await env.add({ ...sameDay, description: SENT, ...expense })
    const back = await env.pix(10_000, refund)
    return { env, spent, back, pairs: [{ refundId: back.id, expenseId: spent.id }] }
  }

  it('sugere, não grava sem pares e grava com pares, podendo repetir', async () => {
    const { env, spent, back, pairs } = await scene()
    const found = await env.suggest({ accountId: 'acc-a' })
    expect(found.companyPairs).toMatchObject([
      {
        refund: { id: back.id },
        expense: { id: spent.id },
        reason: 'mesma-contraparte-mesmo-dia',
      },
    ])
    expect(found.openReimbursements).toMatchObject([{ origin: 'indefinido' }])

    expect(await env.apply(false)).toMatchObject({ linked: [], refused: [] })
    expect(env.partsOf(back.id)).toEqual([])
    expect((await env.apply(true, pairs)).linked).toHaveLength(1)
    expect(env.partsOf(back.id)).toEqual([])
    expect((await env.apply(false, pairs)).linked).toHaveLength(1)
    expect(env.partsOf(back.id)).toEqual([[spent.id, 10_000]])
    expect(await env.apply(false, pairs)).toMatchObject({ linked: [], refused: [] })
  })

  it.each<[string, Partial<CreateTransactionInput>]>([
    ['contraparte diferente', { description: 'Pix enviado - SINTETICO MERCADO LTDA' }],
    ['outra conta', { accountId: 'acc-card' }],
    ['outro dia', { date: day('2026-09-11') }],
    ['outro valor', { amount: 10_001 }],
  ])('%s: só é listado, e a rotina recusa o par', async (_name, expense) => {
    const { env, back, pairs } = await scene(expense)
    const found = await env.suggest()
    expect([found.companyPairs, found.doubtful, found.unpaired]).toEqual([[], [], []])
    expect(found.openReimbursements).toMatchObject([{ refund: { id: back.id } }])
    expect((await env.apply(false, pairs)).refused).toHaveLength(1)
    expect(env.partsOf(back.id)).toEqual([])
  })

  it('dois gastos que combinam: só listado', async () => {
    const { env } = await scene()
    await env.add({ ...sameDay, description: SENT })
    const found = await env.suggest()
    expect([found.companyPairs, found.doubtful]).toEqual([[], []])
    expect(found.openReimbursements).toHaveLength(1)
  })

  it('dois reembolsos para o mesmo gasto: nenhum é sugerido', async () => {
    const { env } = await scene()
    await env.pix(10_000, BARE)
    expect((await env.suggest()).companyPairs).toEqual([])
  })

  it('pessoa com a mesma contraparte: nunca é sugerido nem gravado', async () => {
    const person = `Transferência recebida pelo Pix - ${BARE}`
    const { env, pairs } = await scene({}, person)
    expect((await env.suggest()).companyPairs).toEqual([])
    expect((await env.apply(false, pairs)).refused).toHaveLength(1)
  })

  it('gasto já totalmente devolvido não é candidato', async () => {
    const { env, spent } = await scene()
    const other = await env.pix(10_000, 'sintetico-outro')
    await env.svc.linkRefund(env.ctx, other.id, spent.id, 10_000)
    expect((await env.suggest()).companyPairs).toEqual([])
  })

  it('o gasto do par de empresa com prefixo não se repete na sugestão nova', async () => {
    const { env, spent } = await scene()
    const prefixed = await env.pix(10_000)
    expect((await env.suggest()).companyPairs).toMatchObject([
      { refund: { id: prefixed.id }, expense: { id: spent.id }, reason: 'unico-gasto-do-valor' },
    ])
  })
})
