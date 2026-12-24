import { describe, expect, it } from 'vitest'

import { groupInstallmentsByStatement } from '../domain/installment-months'
import { USER, day, errorCodeOf, makeCardsEnv } from './test-helpers'

describe('groupInstallmentsByStatement', () => {
  const installment = (
    n: number,
    iso: string,
    amount = 10_000,
    advanceId: string | null = null,
  ) => ({
    installmentNumber: n,
    originalAmount: amount,
    originalDate: day(iso),
    advanceId,
    ledgerTransactionId: `t${n}-${iso}`,
  })
  const purchase = (id: string, installments: ReturnType<typeof installment>[]) => ({
    id,
    description: id,
    installmentCount: installments.length,
    installments,
  })
  const days = { closingDay: 10, dueDay: 17, afterKey: '2026-10' }

  it('soma e conta por fatura do ciclo, só depois da atual e sem as antecipadas', () => {
    const months = groupInstallmentsByStatement(
      [
        purchase('a', [
          installment(1, '2026-10-05'),
          installment(2, '2026-11-05'),
          installment(3, '2026-12-05'),
        ]),
        // depois do fechamento: cai na fatura do mês seguinte
        purchase('b', [
          installment(1, '2026-10-11', 5_000),
          installment(2, '2026-11-11', 5_000, 'x'),
        ]),
      ],
      days,
    )
    expect(months).toEqual([
      { statementKey: '2026-11', amount: 15_000, count: 2 },
      { statementKey: '2026-12', amount: 10_000, count: 1 },
    ])
  })

  it('o vínculo do ledger (lançamento movido) vence o ciclo', () => {
    const months = groupInstallmentsByStatement([purchase('a', [installment(2, '2026-11-05')])], {
      ...days,
      statementKeyByTxn: new Map([['t2-2026-11-05', '2027-01']]),
    })
    expect(months).toEqual([{ statementKey: '2027-01', amount: 10_000, count: 1 }])
  })
})

describe('getCardOverview', () => {
  const ctx = { userId: USER }

  async function seed() {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 12_000,
      date: day('2026-10-03'),
      description: 'Mercado',
    })
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 90_000,
      installmentCount: 3,
      date: day('2026-10-04'),
      description: 'Televisão',
    })
    return env
  }

  it('pagamento sem histórico de compras não zera o limite usado', async () => {
    const env = await seed()
    await env.ledger.createTransfer(env.ctx, {
      sourceAccountId: 'chk',
      destinationAccountId: 'card',
      kind: 'CARD_PAYMENT',
      amount: 500_000,
      date: day('2026-10-02'),
      description: 'sintetico-pagamento anterior',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(overview.summary).toMatchObject({ used: 102_000, available: 398_000 })
  })

  it('compõe limite, fatura atual, próximas, parcelas por mês e itens', async () => {
    const env = await seed()
    const overview = await env.svc.getCardOverview(ctx, 'card')

    expect(overview.summary).toMatchObject({ limit: 500_000, used: 102_000, available: 398_000 })
    expect(overview.current).toMatchObject({ statementKey: '2026-10', total: 42_000 })
    expect(overview.current.status).toBe('OPEN')
    expect(overview.upcoming.map((s) => [s.statementKey, s.total, s.installmentsAmount])).toEqual([
      ['2026-11', 30_000, 30_000],
      ['2026-12', 30_000, 30_000],
    ])
    expect(overview.installmentsByMonth).toEqual([
      { statementKey: '2026-11', amount: 30_000, count: 1 },
      { statementKey: '2026-12', amount: 30_000, count: 1 },
    ])
    expect(overview.activePurchases).toEqual([
      expect.objectContaining({
        description: 'Televisão',
        nextNumber: 2,
        installmentCount: 3,
        nextAmount: 30_000,
        remainingCount: 2,
        remainingAmount: 60_000,
        lastStatementKey: '2026-12',
      }),
    ])
    expect(overview.selected.statement.statementKey).toBe('2026-10')
    expect(overview.selected.totals.net).toBe(42_000)
    expect(overview.selected.items.map((i) => [i.txn.description, i.installment])).toEqual([
      ['Mercado', null],
      [expect.stringContaining('Televisão'), { number: 1, count: 3 }],
    ])
  })

  it('seleciona a fatura pedida e cai na atual quando a chave não existe', async () => {
    const env = await seed()
    const next = await env.svc.getCardOverview(ctx, 'card', { statementKey: '2026-11' })
    expect(next.selected.statement.statementKey).toBe('2026-11')
    expect(next.selected.items).toHaveLength(1)

    for (const statementKey of ['1999-01', 'xx']) {
      const fallback = await env.svc.getCardOverview(ctx, 'card', { statementKey })
      expect(fallback.selected.statement.statementKey).toBe('2026-10')
    }
  })

  it('fatura paga de ciclo anterior vai para "anteriores" e a fechada em aberto para payable', async () => {
    const env = await seed()
    env.setNow('2026-10-12')
    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(overview.current.statementKey).toBe('2026-11')
    expect(overview.past.map((s) => s.statementKey)).toEqual(['2026-10'])
    expect(overview.summary.payable.map((s) => [s.statementKey, s.open])).toEqual([
      ['2026-10', 42_000],
    ])
  })

  it('sem fatura gravada devolve a atual vazia, com vencimento do ciclo', async () => {
    const env = makeCardsEnv()
    const overview = await env.svc.getCardOverview(ctx, 'card2')
    // fecha dia 25, vence dia 5: hoje 05/10 -> vence 05/11
    expect(overview.current).toMatchObject({
      id: null,
      statementKey: '2026-11',
      total: 0,
      daysToDue: 31,
      status: 'OPEN',
    })
    expect(overview.selected.items).toEqual([])
    expect(overview.upcoming).toEqual([])
  })

  it('recusa cartão sem ciclo configurado e cartão de outro usuário', async () => {
    const env = makeCardsEnv()
    expect(await errorCodeOf(() => env.svc.getCardOverview(ctx, 'loose'))).toBe(
      'CARD_NOT_CONFIGURED',
    )
    expect(await errorCodeOf(() => env.svc.getCardOverview(ctx, 'other-card'))).toBe(
      'CARD_NOT_FOUND',
    )
  })
})
