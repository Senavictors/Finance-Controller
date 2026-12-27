import { describe, expect, it } from 'vitest'

import { makeCardsEnv } from '@/server/modules/cards/application/test-helpers'
import { day } from '@/server/modules/ledger/testing'
import { applyCardPaymentSuggestion, applyTransferSuggestion } from './aplicar-sugestao'
import { listSuggestions } from './listar-sugestoes'
import type { MatchingDeps } from './ports'

const period = { from: day('2026-09-01'), to: day('2026-10-31') }

function setup() {
  const env = makeCardsEnv()
  const deps: MatchingDeps = {
    ledger: env.ledger,
    cards: env.deps,
    listStatements: (_userId, accountId) => env.svc.listStatements(env.ctx, accountId),
    hasDependents: async () => false,
  }
  const add = async (
    accountId: string,
    kind: 'EXPENSE' | 'INCOME',
    amount: number,
    date: string,
    description: string,
    importHash: string,
  ) =>
    (
      await env.ledger.createTransaction(env.ctx, {
        accountId,
        kind,
        amount,
        date: day(date),
        description,
        importHash,
      })
    ).transaction
  return { env, deps, add }
}

describe('conciliação', () => {
  it('não converte lançamento com partes de reembolso', async () => {
    const { env, deps, add } = setup()
    const out = await add('chk', 'EXPENSE', 50_000, '2026-10-01', 'sintetico TED', 'h-out')
    const into = await add('chk2', 'INCOME', 50_000, '2026-10-02', 'sintetico TED', 'h-in')
    const back = (
      await env.ledger.createTransaction(env.ctx, {
        accountId: 'chk',
        kind: 'ADJUSTMENT',
        amount: 10_000,
        date: day('2026-10-03'),
        description: 'sintetico-amigo',
        tags: ['estorno', 'pix'],
      })
    ).transaction
    await env.ledger.linkRefund(env.ctx, back.id, out.id)
    await expect(
      applyTransferSuggestion(deps, env.ctx.userId, { outgoingId: out.id, incomingId: into.id }),
    ).rejects.toThrow(/vínculos/)
  })

  it('converte o par em transferência preservando o importHash', async () => {
    const { env, deps, add } = setup()
    const out = await add('chk', 'EXPENSE', 50_000, '2026-10-01', 'sintetico TED', 'h-out')
    const into = await add('chk2', 'INCOME', 50_000, '2026-10-02', 'sintetico TED', 'h-in')

    const { transfers } = await listSuggestions(deps, env.ctx.userId, period)
    expect(transfers).toHaveLength(1)
    expect(transfers[0]!.ambiguous).toBe(false)

    await applyTransferSuggestion(deps, env.ctx.userId, {
      outgoingId: out.id,
      incomingId: into.id,
    })
    expect(env.txnsOf('chk').map((t) => [t.kind, t.amount, t.importHash])).toEqual([
      ['TRANSFER', -50_000, 'h-out'],
    ])
    expect(env.txnsOf('chk2').map((t) => [t.kind, t.amount, t.importHash])).toEqual([
      ['TRANSFER', 50_000, 'h-in'],
    ])
    env.expectConsistent()
  })

  it('converte a saída importada no pagamento da fatura em aberto', async () => {
    const { env, deps, add } = setup()
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 30_000,
      installmentCount: 1,
      date: day('2026-09-05'),
      description: 'sintetico compra',
    })
    const paid = await add('chk', 'EXPENSE', 30_000, '2026-09-17', 'Pagamento fatura', 'h-pay')

    const { payments } = await listSuggestions(deps, env.ctx.userId, period)
    expect(payments[0]).toMatchObject({ total: true, ambiguous: false })

    const result = await applyCardPaymentSuggestion(deps, env.ctx.userId, {
      transactionId: paid.id,
      statementId: payments[0]!.statement.statementId,
    })
    expect(result.statement.open).toBe(0)
    expect(env.txnsOf('chk')).toHaveLength(1)
    expect(env.txnsOf('chk')[0]).toMatchObject({ kind: 'CARD_PAYMENT', importHash: 'h-pay' })
    env.expectConsistent()
  })

  it('pagamento recusado (acima do aberto) não apaga o lançamento original', async () => {
    const { env, deps, add } = setup()
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 1_000,
      installmentCount: 1,
      date: day('2026-09-05'),
      description: 'sintetico compra',
    })
    const paid = await add('chk', 'EXPENSE', 9_000, '2026-09-17', 'Pagamento fatura', 'h-x')
    const [statement] = env.statementsOf('card')

    await expect(
      applyCardPaymentSuggestion(deps, env.ctx.userId, {
        transactionId: paid.id,
        statementId: statement!.id,
      }),
    ).rejects.toThrow()
    expect(env.txnsOf('chk').map((t) => t.id)).toEqual([paid.id])
    env.expectConsistent()
  })
})

describe('transferência e cartão', () => {
  it.each([
    ['card', 'chk'],
    ['chk', 'card'],
  ])('recusa %s -> %s: pagamento de fatura tem fluxo próprio', async (from, to) => {
    const { env, deps, add } = setup()
    const out = await add(from, 'EXPENSE', 50_000, '2026-10-01', 'sintetico', 'h-out')
    const into = await add(to, 'INCOME', 50_000, '2026-10-01', 'sintetico', 'h-in')
    await expect(
      applyTransferSuggestion(deps, env.ctx.userId, { outgoingId: out.id, incomingId: into.id }),
    ).rejects.toThrow('Cartão de crédito')
    env.expectConsistent()
  })
})
