/** Dívida inicial de cartão novo: "Saldo anterior" na fatura aberta (FC2-EX-12). */
import { describe, expect, it } from 'vitest'

import { createAccountsService } from '@/server/modules/accounts/application/accounts-service'
import { InMemoryAccountRepository } from '@/server/modules/accounts/application/test-helpers'
import { toFlexTx } from '@/server/modules/budget/domain/ledger-rows'
import { computeFlex } from '@/server/modules/budget/domain/flex'
import { OPENING_DEBT_TAG } from '@/server/modules/ledger'
import { analyze } from '@/server/modules/reports/domain/analyze'

import { USER, day, makeCardsEnv } from './test-helpers'

const input = {
  name: 'sintetico-cartao',
  type: 'CREDIT_CARD' as const,
  creditLimit: 100_000,
  closingDay: 10,
  dueDay: 17,
}

/** Contas e cartões sobre o mesmo ledger em memória; hoje é 2026-10-05. */
function makeEnv() {
  const env = makeCardsEnv()
  const accounts = new InMemoryAccountRepository(env.ledgerRepo)
  const insert = accounts.insert.bind(accounts)
  accounts.insert = async (row, tx) => {
    const record = await insert(row, tx)
    env.cardsRepo.addAccount(record)
    return record
  }
  let seq = 0
  const service = createAccountsService({
    accounts,
    ledger: env.ledger,
    clock: env.clock,
    newId: () => `sintetico-${++seq}`,
    cardUsage: (userId, accountId, limit) => env.svc.getCardUsage({ userId }, accountId, limit),
    cardOpeningDebt: (userId, uow, debt) => env.svc.recordOpeningDebt({ userId }, uow, debt),
  })
  return { ...env, service }
}

async function newCard(env: ReturnType<typeof makeEnv>, openingDate?: Date) {
  return env.service.createAccount(USER, { ...input, openingBalance: -40_000, openingDate })
}

function monthSpend(env: ReturnType<typeof makeEnv>, accountId: string) {
  const txns = env.txnsOf(accountId)
  const flex = computeFlex({
    today: '2026-10-05',
    cycle: { start: '2026-10-01', end: '2026-10-31' },
    flexCents: 90_000,
    flexCategoryIds: [],
    watchlists: [],
    transactions: txns.map((t) =>
      toFlexTx({
        ...t,
        date: t.date.toISOString().slice(0, 10),
        refundOf: null,
        accountType: 'CREDIT_CARD',
      }),
    ),
  })
  const report = analyze(
    txns.map((t) => ({
      ...t,
      account: { id: accountId, name: input.name, type: 'CREDIT_CARD' },
      category: null,
      rootCategory: null,
    })),
    { from: '2026-10-01', to: '2026-10-31' },
  )
  return { flex: flex.spentCents, report: report.totals.expense }
}

describe('dívida inicial do cartão', () => {
  it('entra uma vez na fatura aberta, no limite e no saldo, fora do gasto', async () => {
    const env = makeEnv()
    const { account } = await newCard(env)

    const txns = env.txnsOf(account.id)
    expect(txns).toHaveLength(1)
    expect(txns[0]).toMatchObject({
      kind: 'ADJUSTMENT',
      amount: -40_000,
      description: 'Saldo anterior',
      tags: [OPENING_DEBT_TAG],
      excludeFromBudget: true,
      statementKey: '2026-10',
    })
    const [statement] = await env.svc.listStatements(env.ctx, account.id)
    expect(statement).toMatchObject({ total: 40_000, open: 40_000, predicted: 0 })
    expect(account.usage).toMatchObject({ used: 40_000, available: 60_000 })
    expect(account.balance.current).toBe(-40_000)
    expect(monthSpend(env, account.id)).toEqual({ flex: 0, report: 0 })
    env.expectConsistent()
  })

  it('é paga pelo pagar fatura: em aberto 0 e limite liberado', async () => {
    const env = makeEnv()
    const { account } = await newCard(env)
    await env.fund('chk', 100_000)

    await env.svc.payStatement(env.ctx, {
      statementId: env.statementByKey(account.id, '2026-10').id,
      sourceAccountId: 'chk',
      amount: 40_000,
      date: day('2026-10-05'),
    })

    const [statement] = await env.svc.listStatements(env.ctx, account.id)
    expect(statement).toMatchObject({ total: 40_000, open: 0 })
    const after = await env.service.getAccount(USER, account.id)
    expect(after.usage).toMatchObject({ used: 0, available: 100_000 })
    expect(after.balance.current).toBe(0)
  })

  it('data de outro ciclo ou futura vira hoje, na fatura aberta', async () => {
    for (const date of ['2026-08-01', '2026-10-08']) {
      const env = makeEnv()
      const { account } = await newCard(env, day(date))
      expect(env.txnsOf(account.id)[0]).toMatchObject({
        date: day('2026-10-05'),
        statementKey: '2026-10',
      })
    }
  })

  it('compra devolve o mesmo uso de cardUsage, com o aviso coerente', async () => {
    const env = makeEnv()
    const { account } = await newCard(env)
    // Acerto antigo positivo, sem marca: abate o saldo do ledger, não o limite usado.
    await env.fund(account.id, 30_000)

    const result = await env.svc.createCardPurchase(env.ctx, {
      accountId: account.id,
      amount: 70_000,
      date: day('2026-10-05'),
      description: 'sintetico-compra',
    })
    const usage = await env.svc.getCardUsage(env.ctx, account.id, input.creditLimit)

    expect(usage).toEqual({ used: 100_000, available: 0, excess: 10_000 })
    expect(result.position.usage).toMatchObject(usage)
    expect(result.position.warnings.map((w) => w.code)).toEqual(['CREDIT_LIMIT_EXCEEDED'])
    expect(result.limitWarning).toBe('LIMIT_EXCEEDED')
  })

  it('a tag reservada não entra nem sai por criação ou edição comum', async () => {
    const env = makeEnv()
    const { account } = await newCard(env)
    const debtId = env.txnsOf(account.id)[0]!.id
    const common = await env.ledger.createTransaction(env.ctx, {
      accountId: account.id,
      kind: 'ADJUSTMENT',
      amount: -1_000,
      date: day('2026-10-05'),
      description: 'sintetico-acerto',
      tags: ['Saldo-Inicial', 'sintetico-tag'],
    })
    expect(common.transaction.tags).toEqual(['sintetico-tag'])

    const added = await env.ledger.updateTransaction(env.ctx, common.transaction.id, {
      tags: [OPENING_DEBT_TAG],
    })
    expect(added.transaction.tags).toEqual([])
    const removed = await env.ledger.updateTransaction(env.ctx, debtId, { tags: [] })
    expect(removed.transaction.tags).toEqual([OPENING_DEBT_TAG])
  })

  it('cartão só com a dívida inicial ainda pode ser excluído, mas não muda de tipo', async () => {
    const env = makeEnv()
    const { account } = await newCard(env)
    await expect(
      env.service.updateAccount(USER, account.id, { type: 'CHECKING' }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_TYPE_LOCKED' })

    await env.service.deleteAccount(USER, account.id)
    expect(env.txnsOf(account.id)).toEqual([])
  })
})
