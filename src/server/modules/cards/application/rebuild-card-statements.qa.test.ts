import { describe, expect, it } from 'vitest'
import { getStatementCycle, getStatementCycleByKey } from '../domain/statement-cycle'
import { day, errorCodeOf, makeCardsEnv, type CardsEnv } from './test-helpers'

/** Revisão de QA da FC2-F1-11 (dados 100% sintéticos). Os defeitos achados estão corrigidos. */

const rebuild = (env: CardsEnv) => env.svc.rebuildCardStatements(env.ctx, { accountId: 'card' })
const sync = (env: CardsEnv) => env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })

function setDays(env: CardsEnv, closingDay: number, dueDay: number) {
  Object.assign(env.cardsRepo.accounts.get('card')!, { closingDay, dueDay })
}

async function spend(env: CardsEnv, date: string, cents = 1_000) {
  const { transaction } = await env.ledger.createTransaction(env.ctx, {
    accountId: 'card',
    kind: 'EXPENSE',
    amount: cents,
    date: day(date),
    description: 'Compra sintetica',
  })
  return transaction.id
}

const buy = (env: CardsEnv, date: string, installmentCount = 1, amount = 9_000) =>
  env.svc.createCardPurchase(env.ctx, {
    accountId: 'card',
    amount,
    installmentCount,
    date: day(date),
    description: 'Compra sintetica',
  })

const ledgerFacts = (env: CardsEnv) =>
  env
    .txnsOf('card')
    .map((t) => `${t.id}|${t.amount}|${t.date.toISOString()}|${t.kind}`)
    .sort()

/** Cada lançamento reatribuível está no ciclo da própria data; datas das faturas batem. */
function expectRebuilt(env: CardsEnv, closingDay: number, dueDay: number) {
  for (const txn of env.txnsOf('card')) {
    if (txn.kind === 'CARD_PAYMENT' || txn.kind === 'ADJUSTMENT') continue
    expect(txn.statementKey).toBe(
      getStatementCycle({ purchaseDate: txn.date, closingDay, dueDay }).statementKey,
    )
  }
  for (const row of env.statementsOf('card')) {
    const cycle = getStatementCycleByKey({ statementKey: row.statementKey, closingDay, dueDay })
    expect(row).toMatchObject({ ...cycle })
  }
  env.expectConsistent()
}

const DATES = [
  '2026-01-01',
  '2026-01-31',
  '2026-02-01',
  '2026-02-28',
  '2026-03-01',
  '2026-03-31',
  '2026-04-30',
  '2026-10-25',
  '2026-10-26',
  '2026-11-28',
  '2026-12-31',
  '2027-01-01',
  '2028-02-29',
]

const DAY_CHANGES: Array<[number, number, number, number]> = [
  [1, 10, 25, 5],
  [1, 10, 28, 7],
  [1, 10, 29, 10],
  [1, 10, 30, 10],
  [1, 10, 31, 10],
  [1, 10, 1, 20], // só o vencimento
  [1, 10, 1, 1], // só o vencimento, mudando de mês
  [1, 10, 5, 10], // só o fechamento
  [10, 17, 10, 5],
  [10, 5, 10, 17],
  [25, 5, 25, 28],
  [28, 28, 29, 30],
  [31, 31, 28, 7],
]

describe('QA F1-11: matriz de mudança de dias', () => {
  it.each(DAY_CHANGES)('%i/%i -> %i/%i, sem pagamento', async (c1, d1, c2, d2) => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    setDays(env, c1, d1)
    for (const date of DATES) await spend(env, date)
    await sync(env)
    const facts = ledgerFacts(env)
    const position = await env.ledger.getAccountPosition(env.ctx, 'card')
    setDays(env, c2, d2)

    await rebuild(env)

    expectRebuilt(env, c2, d2)
    expect(ledgerFacts(env)).toEqual(facts)
    const after = await env.ledger.getAccountPosition(env.ctx, 'card')
    expect([after.current, after.projected]).toEqual([position.current, position.projected])
    expect((await rebuild(env)).moved).toBe(0)
    expect((await rebuild(env)).statementsUpdated).toBe(0)
    // nada fica estragado para o dia a dia
    await sync(env)
    for (const date of ['2025-12-15', '2026-06-15', '2028-05-05']) await buy(env, date)
  })

  it('parceladas futuras, estorno e fatura com crédito seguem os dias novos', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    setDays(env, 1, 10)
    const { transactions } = await buy(env, '2026-11-20', 12, 120_000)
    const small = await spend(env, '2026-10-20', 1_000)
    await sync(env)
    await env.svc.refundCardTransaction(env.ctx, {
      originalTransactionId: transactions[0]!.id,
      amount: 10_000,
      date: day('2026-12-10'),
    })
    await env.ledger.createTransaction(env.ctx, {
      accountId: 'card',
      kind: 'INCOME',
      amount: 3_000,
      date: day('2026-10-20'),
      refundOfId: small,
      description: 'Estorno sintetico',
    })
    await sync(env)
    setDays(env, 25, 5)

    await rebuild(env)

    expectRebuilt(env, 25, 5)
    expect(env.statementByKey('card', '2026-11').totalAmount).toBe(-2_000)
    const total = env.statementsOf('card').reduce((sum, s) => sum + s.totalAmount, 0)
    expect(total).toBe(120_000 - 10_000 + 1_000 - 3_000)
  })

  it('cartão sem lançamentos devolve zeros', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    expect(await rebuild(env)).toMatchObject({
      moved: 0,
      skipped: 0,
      statementsUpdated: 0,
      statementsRemoved: 0,
      statements: [],
    })
  })

  it('fatura paga + pulado: segunda execução não altera nada', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    setDays(env, 1, 10)
    await env.fund('chk', 100_000)
    await spend(env, '2026-10-28')
    await spend(env, '2026-11-28')
    await sync(env)
    await env.svc.payStatement(env.ctx, {
      statementId: env.statementByKey('card', '2026-12').id,
      sourceAccountId: 'chk',
      amount: 500,
      date: day('2026-12-23'),
    })
    setDays(env, 25, 5)
    await rebuild(env)
    const snapshot = structuredClone([env.statementsOf('card'), env.txnsOf('card')])
    expect(await rebuild(env)).toMatchObject({ moved: 0, skipped: 1, statementsUpdated: 0 })
    expect([env.statementsOf('card'), env.txnsOf('card')]).toEqual(snapshot)
  })

  it('lançamento solto pulado não é ligado depois à fatura paga', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    setDays(env, 1, 10)
    await env.fund('chk', 100_000)
    await spend(env, '2026-11-28')
    await sync(env)
    const paid = env.statementByKey('card', '2026-12')
    await env.svc.payStatement(env.ctx, {
      statementId: paid.id,
      sourceAccountId: 'chk',
      amount: 500,
      date: day('2026-12-23'),
    })
    setDays(env, 25, 5)
    const loose = await spend(env, '2026-10-28') // ciclo novo = 2026-12, a paga
    expect(await rebuild(env)).toMatchObject({ skipped: 1 })
    expect(env.ledgerRepo.txns.get(loose)!.statementId).toBeNull()
    // comportamento anterior do sync (fora desta task): ele liga o solto à fatura paga
    await sync(env)
    expect(env.ledgerRepo.txns.get(loose)!.statementId).toBe(paid.id)
  })
})

/** Dias mudados SEM recálculo ("Só as próximas"), com uma compra já vinculada em outubro. */
async function changedWithoutRebuild(from: [number, number], to: [number, number]) {
  const env = makeCardsEnv({ today: '2026-10-05' })
  setDays(env, ...from)
  await buy(env, '2026-10-05')
  setDays(env, ...to)
  return env
}

describe('QA F1-11: risco de (conta, periodStart) repetido', () => {
  it('a troca dos valores provisórios (1/10 -> 25/5 e 28/7) não colide', async () => {
    for (const to of [
      [25, 5],
      [28, 7],
    ] as Array<[number, number]>) {
      const env = await changedWithoutRebuild([1, 10], to)
      for (const date of ['2026-10-05', '2026-10-30', '2026-11-05', '2026-09-15']) {
        await spend(env, date)
        await env.svc.listStatements(env.ctx, 'card')
        await buy(env, date)
      }
    }
  })

  it('"Só as próximas" 10/17 -> 10/5, compra no ciclo já existente', async () => {
    const env = await changedWithoutRebuild([10, 17], [10, 5])
    expect(await errorCodeOf(() => buy(env, '2026-10-05'))).toBeUndefined()
  })

  it('10/17 -> 10/5, lançamento solto quebra listStatements e o sync', async () => {
    const env = await changedWithoutRebuild([10, 17], [10, 5])
    await spend(env, '2026-10-05')
    expect(await errorCodeOf(() => env.svc.listStatements(env.ctx, 'card'))).toBeUndefined()
  })

  it('DEFEITO: 28/28 -> 29/30, o início 01/03 se repete mesmo mudando o fechamento', async () => {
    const env = makeCardsEnv({ today: '2027-03-05' })
    setDays(env, 28, 28) // vence no mês seguinte
    await buy(env, '2027-03-05') // fecha 28/03, período começa 01/03, chave 2027-04
    setDays(env, 29, 30) // vence no mesmo mês; o ciclo de março continua começando em 01/03
    expect(await errorCodeOf(() => buy(env, '2027-03-05'))).toBeUndefined()
  })

  it('o recálculo, sem fatura paga, desfaz o bloqueio', async () => {
    const env = await changedWithoutRebuild([10, 17], [10, 5])
    await rebuild(env)
    await spend(env, '2026-10-05')
    await env.svc.listStatements(env.ctx, 'card')
    await buy(env, '2026-10-05')
    expectRebuilt(env, 10, 5)
  })

  async function paidThenRebuilt() {
    const env = makeCardsEnv({ today: '2026-10-05' })
    await env.fund('chk', 100_000)
    await buy(env, '2026-10-05') // 10/17: chave 2026-10, período começa 11/09
    await env.svc.payStatement(env.ctx, {
      statementId: env.statementByKey('card', '2026-10').id,
      sourceAccountId: 'chk',
      amount: 9_000,
      date: day('2026-10-05'),
    })
    setDays(env, 10, 5)
    await rebuild(env)
    return env
  }

  it('DEFEITO: com fatura paga, compra no mesmo período falha após o recálculo', async () => {
    const env = await paidThenRebuilt()
    expect(await errorCodeOf(() => buy(env, '2026-10-05'))).toBeUndefined()
  })

  it('DEFEITO: com fatura paga, lançamento solto quebra a listagem após o recálculo', async () => {
    const env = await paidThenRebuilt()
    await spend(env, '2026-10-05')
    expect(await errorCodeOf(() => env.svc.listStatements(env.ctx, 'card'))).toBeUndefined()
  })

  it('o sync geral segue funcionando para todos os cartões', async () => {
    const env = await changedWithoutRebuild([10, 17], [10, 5])
    await spend(env, '2026-10-05')
    const result = await env.svc.syncCardStatuses(env.ctx)
    expect(result.cards.find((c) => c.accountId === 'card')).toMatchObject({ linked: 1 })
    env.expectConsistent()
  })
})

describe('início ocupado também ao mover e estornar', () => {
  it.each(['mover', 'estornar'])('%s para uma fatura que ainda não existe', async (action) => {
    const env = makeCardsEnv({ today: '2026-10-05' })
    const { transactions } = await buy(env, '2026-10-05') // 10/17: chave 2026-10 desde 11/09
    setDays(env, 10, 5) // a chave 2026-11 também começaria em 11/09
    const id = transactions[0]!.id
    if (action === 'mover') {
      await env.svc.moveTransactionToStatement(env.ctx, {
        transactionId: id,
        targetStatementKey: '2026-11',
      })
    } else {
      await env.svc.refundCardTransaction(env.ctx, {
        originalTransactionId: id,
        amount: 1_000,
        date: day('2026-10-05'),
      })
    }
    expect(env.statementByKey('card', '2026-11').periodStart).toEqual(day('2026-09-12'))
    env.expectConsistent()
  })
})
