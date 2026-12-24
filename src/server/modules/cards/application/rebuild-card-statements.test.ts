import { describe, expect, it, vi } from 'vitest'
import { getStatementCycleByKey } from '../domain/statement-cycle'
import { OTHER_USER, day, errorCodeOf, makeCardsEnv, type CardsEnv } from './test-helpers'

const rebuild = (env: CardsEnv, accountId = 'card') =>
  env.svc.rebuildCardStatements(env.ctx, { accountId })

/** Muda os dias do cartão, como o `PATCH /api/accounts/[id]` faria. */
function setDays(env: CardsEnv, closingDay: number, dueDay: number) {
  Object.assign(env.cardsRepo.accounts.get('card')!, { closingDay, dueDay })
}

async function spend(env: CardsEnv, date: string, cents: number) {
  const { transaction } = await env.ledger.createTransaction(env.ctx, {
    accountId: 'card',
    kind: 'EXPENSE',
    amount: cents,
    date: day(date),
    description: 'Compra sintetica',
  })
  return transaction.id
}

const txn = (env: CardsEnv, id: string) => env.ledgerRepo.txns.get(id)!
const keys = (env: CardsEnv) => env.statementsOf('card').map((s) => s.statementKey)

/** Faturas + lançamentos, para provar que nada mudou. */
const snapshot = (env: CardsEnv) =>
  structuredClone({ statements: env.statementsOf('card'), txns: env.txnsOf('card') })

/** Cartão 1/10 com três compras sintéticas já sincronizadas. */
async function provisionalCard() {
  const env = makeCardsEnv({ today: '2026-12-23' })
  setDays(env, 1, 10)
  const early = await spend(env, '2026-10-15', 10_000)
  const late = await spend(env, '2026-10-28', 20_000)
  const next = await spend(env, '2026-11-28', 30_000)
  await env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })
  expect(txn(env, early).statementKey).toBe('2026-11')
  expect(txn(env, late).statementKey).toBe('2026-11')
  expect(txn(env, next).statementKey).toBe('2026-12')
  return { env, early, late, next }
}

function expectCycleDates(env: CardsEnv, key: string, closingDay: number, dueDay: number) {
  const { periodStart, periodEnd, closingDate, dueDate } = getStatementCycleByKey({
    statementKey: key,
    closingDay,
    dueDay,
  })
  expect(env.statementByKey('card', key)).toMatchObject({
    periodStart,
    periodEnd,
    closingDate,
    dueDate,
  })
}

describe('rebuildCardStatements', () => {
  it('CA-01: move para o ciclo novo, regrava as datas e os totais batem', async () => {
    const { env, early, late, next } = await provisionalCard()
    setDays(env, 25, 5)

    const result = await rebuild(env)

    expect(result).toMatchObject({ moved: 2, skipped: 0, statementsRemoved: 0 })
    expect(txn(env, early).statementKey).toBe('2026-11')
    expect(txn(env, late).statementKey).toBe('2026-12')
    expect(txn(env, next).statementKey).toBe('2027-01')
    expect(keys(env)).toEqual(['2026-11', '2026-12', '2027-01'])
    for (const key of keys(env)) expectCycleDates(env, key, 25, 5)
    expect(env.statementByKey('card', '2026-11').closingDate).toEqual(day('2026-10-25'))
    expect(env.statementByKey('card', '2026-11').dueDate).toEqual(day('2026-11-05'))
    expect(result.statements.map((s) => s.total)).toEqual([10_000, 20_000, 30_000])
    env.expectConsistent()
  })

  it('fatura que fica sem lançamento é removida', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    setDays(env, 1, 10)
    const id = await spend(env, '2026-10-28', 20_000)
    await env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })
    setDays(env, 25, 5)

    const result = await rebuild(env)

    expect(result).toMatchObject({ moved: 1, statementsRemoved: 1 })
    expect(keys(env)).toEqual(['2026-12'])
    expect(txn(env, id).statementKey).toBe('2026-12')
    env.expectConsistent()
  })

  it('CA-02: fatura com pagamento fica intacta e quem cairia nela é pulado', async () => {
    const { env, early, late, next } = await provisionalCard()
    await env.fund('chk', 100_000)
    // paga parte da fatura 2026-12 (a da compra de 28/11)
    const paid = env.statementByKey('card', '2026-12')
    await env.svc.payStatement(env.ctx, {
      statementId: paid.id,
      sourceAccountId: 'chk',
      amount: 5_000,
      date: day('2026-12-23'),
    })
    const frozenBefore = structuredClone(env.statementByKey('card', '2026-12'))
    setDays(env, 25, 5)

    const result = await rebuild(env)

    // `late` iria para 2026-12 (paga): fica; `next` está na paga e nem é considerado
    expect(result).toMatchObject({ moved: 0, skipped: 1 })
    expect(env.statementByKey('card', '2026-12')).toEqual(frozenBefore)
    expect(txn(env, early).statementKey).toBe('2026-11')
    expect(txn(env, late).statementKey).toBe('2026-11')
    expect(txn(env, next).statementId).toBe(paid.id)
    expectCycleDates(env, '2026-11', 25, 5)
    env.expectConsistent()
  })

  it('CA-03: lançamento movido pelo usuário não muda de fatura, que também é mantida', async () => {
    const { env, late } = await provisionalCard()
    await env.svc.moveTransactionToStatement(env.ctx, {
      transactionId: late,
      targetStatementKey: '2026-10',
    })
    const manual = txn(env, late).statementId
    setDays(env, 25, 5)

    await rebuild(env)

    expect(txn(env, late).statementId).toBe(manual)
    expect(txn(env, late).statementKey).toBe('2026-10')
    expectCycleDates(env, '2026-10', 25, 5)
    env.expectConsistent()
  })

  it('CA-04: a segunda execução não move nem altera nada', async () => {
    const { env } = await provisionalCard()
    setDays(env, 25, 5)
    await rebuild(env)
    const before = snapshot(env)

    const again = await rebuild(env)

    expect(again).toMatchObject({
      moved: 0,
      skipped: 0,
      statementsUpdated: 0,
      statementsRemoved: 0,
    })
    expect(snapshot(env)).toEqual(before)
  })

  it('CA-05: a posição da conta não muda', async () => {
    const { env } = await provisionalCard()
    const before = await env.ledger.getAccountPosition(env.ctx, 'card')
    setDays(env, 25, 5)
    await rebuild(env)
    expect(await env.ledger.getAccountPosition(env.ctx, 'card')).toEqual(before)
  })

  it('CA-06: cartão de outro usuário ou inexistente => CARD_NOT_FOUND, sem escrita', async () => {
    const { env } = await provisionalCard()
    const before = snapshot(env)
    expect(await errorCodeOf(() => rebuild(env, 'nao-existe'))).toBe('CARD_NOT_FOUND')
    expect(await errorCodeOf(() => rebuild(env, 'chk'))).toBe('CARD_NOT_FOUND')
    expect(
      await errorCodeOf(() =>
        env.svc.rebuildCardStatements({ userId: OTHER_USER }, { accountId: 'card' }),
      ),
    ).toBe('CARD_NOT_FOUND')
    expect(await errorCodeOf(() => rebuild(env, 'loose'))).toBe('CARD_NOT_CONFIGURED')
    expect(snapshot(env)).toEqual(before)
  })

  it('só o vencimento muda de mês: os inícios de ciclo trocam de chave sem colidir', async () => {
    const env = makeCardsEnv({ today: '2026-12-23' })
    const october = await spend(env, '2026-10-05', 10_000) // fatura 2026-10 (fecha 10/10)
    const november = await spend(env, '2026-11-05', 20_000) // fatura 2026-11 (fecha 10/11)
    await env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })
    setDays(env, 10, 5) // passa a vencer no mês seguinte: cada ciclo ganha a chave seguinte

    const result = await rebuild(env)

    expect(result).toMatchObject({ moved: 2, skipped: 0, statementsRemoved: 1 })
    expect(txn(env, october).statementKey).toBe('2026-11')
    expect(txn(env, november).statementKey).toBe('2026-12')
    expectCycleDates(env, '2026-11', 10, 5)
    expectCycleDates(env, '2026-12', 10, 5)
    env.expectConsistent()
  })

  it('início de ciclo já ocupado por fatura paga: a fatura aberta começa no dia seguinte', async () => {
    const env = makeCardsEnv({ today: '2026-10-05' })
    await env.fund('chk', 100_000)
    await spend(env, '2026-10-05', 10_000)
    await env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })
    const paid = env.statementByKey('card', '2026-10')
    await env.svc.payStatement(env.ctx, {
      statementId: paid.id,
      sourceAccountId: 'chk',
      amount: 10_000,
      date: day('2026-10-05'),
    })
    const unlinked = await spend(env, '2026-10-05', 3_000)
    setDays(env, 10, 5) // o mesmo período agora é a chave 2026-11

    const result = await rebuild(env)

    expect(result).toMatchObject({ moved: 1, skipped: 0 })
    expect(txn(env, unlinked).statementKey).toBe('2026-11')
    expect(env.statementByKey('card', '2026-11').periodStart).toEqual(day('2026-09-12'))
    expect((await rebuild(env)).statementsUpdated).toBe(0)
    env.expectConsistent()
  })

  it('saldo inicial sem fatura continua fora; falha no meio desfaz tudo', async () => {
    const { env } = await provisionalCard()
    await env.fund('card', -50_000)
    setDays(env, 25, 5)
    const before = snapshot(env)
    env.cardsRepo.failOn('updateStatementCycle', 2)

    await expect(rebuild(env)).rejects.toThrow('falha injetada')
    expect(snapshot(env)).toEqual(before)

    await rebuild(env)
    expect(env.txnsOf('card').find((t) => t.kind === 'ADJUSTMENT')!.statementId).toBeNull()
    env.expectConsistent()
  })
})

describe('rebuildCardStatements: proteções da transação', () => {
  async function outdated() {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 10_000,
      date: day('2026-10-05'),
      description: 'Compra sintetica',
    })
    Object.assign(env.cardsRepo.accounts.get('card')!, { closingDay: 1, dueDay: 8 })
    return env
  }

  it('pede 120 s ao ledger', async () => {
    const env = await outdated()
    const transactions = vi.spyOn(env.ledgerRepo, 'withTransaction')
    await env.svc.rebuildCardStatements(env.ctx, { accountId: 'card' })
    const [, options] = transactions.mock.calls[0] as unknown[]
    expect(options).toEqual({ timeoutMs: 120_000 })
  })

  it('se apagar menos faturas que o esperado, desfaz tudo', async () => {
    const env = await outdated()
    const snapshot = () => structuredClone([env.statementsOf('card'), env.txnsOf('card')])
    const before = snapshot()
    vi.spyOn(env.cardsRepo, 'deleteStatements').mockResolvedValue(0)
    expect(
      await errorCodeOf(() => env.svc.rebuildCardStatements(env.ctx, { accountId: 'card' })),
    ).toBe('CONCURRENT_UPDATE')
    expect(snapshot()).toEqual(before)
  })
})
