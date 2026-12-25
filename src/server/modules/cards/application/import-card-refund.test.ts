import { describe, expect, it } from 'vitest'

import { toFlexTx } from '@/server/modules/budget/domain/ledger-rows'
import { undoImportBatch } from '@/server/modules/imports/application/undo-batch'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import type { ImportDeps, UndoImportDeps } from '@/server/modules/imports/application/ports'
import type { ImportEntryInput } from '@/server/modules/imports/domain/entries'
import { isUpcomingRecurrence } from '../domain/statement-split'
import { makeCardsEnv, day, USER, type CardsEnv } from './test-helpers'

/**
 * Importação de ponta a ponta sobre o ledger e os cartões reais (repositórios em memória), com a
 * mesma ligação de `imports/infra/default-deps.ts`. Cartão: fecha dia 10, vence dia 17; hoje é
 * 2026-10-05, então a fatura aberta é a `2026-10`.
 */
function setup() {
  const env = makeCardsEnv()
  const batches = new Map<string, { id: string; createdAt: Date; status: 'PROCESSED' | 'UNDONE' }>()
  const rows = () => [...env.ledgerRepo.txns.values()]
  const deps: ImportDeps = {
    ledger: env.ledger,
    createRefund: (userId, input) => env.svc.createImportedRefund({ userId }, input),
    accounts: {
      list: async () => [
        { id: 'card', name: 'sintetico-cartao', isArchived: false },
        { id: 'chk', name: 'sintetico-conta', isArchived: false },
      ],
      create: async () => {
        throw new Error('não usado')
      },
    },
    categories: {
      list: async () => [],
      create: async () => {
        throw new Error('não usado')
      },
    },
    batches: {
      findByFingerprint: async () => null,
      async create() {
        const id = `sintetico-lote-${batches.size + 1}`
        batches.set(id, { id, createdAt: new Date(0), status: 'PROCESSED' })
        return { id, status: 'PENDING', newCount: 0, duplicateCount: 0 }
      },
      finish: async () => {},
      existingHashes: async (_userId, hashes) =>
        new Set(hashes.filter((hash) => rows().some((txn) => txn.importHash === hash))),
      listRecent: async () => [],
    },
  }
  const undoDeps: UndoImportDeps = {
    ledger: env.ledger,
    history: {
      listRecent: async () => [],
      findBatch: async (_userId, id) => ({ ...batches.get(id)!, mergeLog: [] }),
      listTransactions: async (_userId, batchId) =>
        rows()
          .filter((txn) => txn.importBatchId === batchId)
          .map((txn) => ({ ...txn, hasDependents: false })),
      markUndone: async (_userId, id) => {
        batches.get(id)!.status = 'UNDONE'
      },
    },
  }

  const entry = (
    externalId: string,
    kind: ImportEntryInput['kind'],
    amountCents: number,
    date: string,
    account = 'sintetico-cartao',
  ): ImportEntryInput => ({
    externalId,
    kind,
    amountCents,
    date,
    account,
    description: `sintetico-${externalId}`,
  })
  const run = (...entries: ImportEntryInput[]) =>
    importEntries(deps, { userId: USER }, { source: 'sintetico', entries })
  const sync = () => env.svc.syncCardStatuses(env.ctx, { accountId: 'card' })
  const used = async () => (await env.svc.getCardUsage(env.ctx, 'card', 500_000)).used
  const find = (externalId: string) =>
    env.txnsOf('card').find((txn) => txn.description === `sintetico-${externalId}`)!
  const keyOf = (externalId: string) => find(externalId).statementKey
  const openOf = async (key: string) => {
    const list = await env.svc.listStatements(env.ctx, 'card')
    return list.find((row) => row.statementKey === key)!.open
  }
  const pay = async (key: string, amount: number) => {
    await sync()
    await env.fund('chk', amount)
    await env.svc.payStatement(env.ctx, {
      statementId: env.statementByKey('card', key).id,
      sourceAccountId: 'chk',
      amount,
      date: day('2026-10-05'),
    })
  }
  return { env, deps, undoDeps, entry, run, sync, used, find, keyOf, openOf, pay }
}

describe('estorno importado entra na fatura (FC2-EX-16)', () => {
  it('compra 800, estorno 100 e pagamento 700: em aberto 0 e usado 0', async () => {
    const t = setup()
    await t.run(t.entry('compra', 'expense', 80_000, '2026-10-01'))
    await t.sync()
    await t.run(t.entry('estorno', 'refund', 10_000, '2026-10-02'))
    expect(t.find('estorno')).toMatchObject({
      kind: 'ADJUSTMENT',
      amount: 10_000,
      date: day('2026-10-02'),
      categoryId: null,
      statementKey: '2026-10',
    })
    expect(await t.used()).toBe(70_000)

    await t.pay('2026-10', 70_000)
    expect(await t.openOf('2026-10')).toBe(0)
    expect(await t.used()).toBe(0)
    t.env.expectConsistent()
  })

  it('compra e estorno no mesmo lote, antes de o sync vincular a compra', async () => {
    const t = setup()
    await t.run(
      t.entry('compra', 'expense', 80_000, '2026-10-01'),
      t.entry('estorno', 'refund', 10_000, '2026-10-02'),
    )
    expect(await t.used()).toBe(70_000)
    expect(await t.openOf('2026-10')).toBe(70_000)
    t.env.expectConsistent()
  })

  it('estorno antigo sem fatura de ciclo pago não abate, e o sync não o vincula', async () => {
    const t = setup()
    await t.run(t.entry('antiga', 'expense', 20_000, '2026-09-01'))
    await t.pay('2026-09', 20_000)
    await t.env.ledger.createTransaction(t.env.ctx, {
      accountId: 'card',
      kind: 'ADJUSTMENT',
      amount: 15_000,
      date: day('2026-09-02'),
      description: 'sintetico-estorno-antigo',
      tags: ['estorno'],
    })
    await t.run(t.entry('atual', 'expense', 30_000, '2026-10-01'))
    await t.sync()
    await t.env.svc.rebuildCardStatements(t.env.ctx, { accountId: 'card' })
    expect(t.find('estorno-antigo').statementId).toBeNull()
    expect(await t.used()).toBe(30_000)
  })

  it('ciclo pago: vai para a fatura aberta atual e fica lá no sync e no recálculo', async () => {
    const t = setup()
    await t.run(t.entry('antiga', 'expense', 20_000, '2026-09-01'))
    await t.pay('2026-09', 20_000)
    await t.run(
      t.entry('atual', 'expense', 30_000, '2026-10-01'),
      t.entry('estorno', 'refund', 5_000, '2026-09-02'),
    )
    expect(t.keyOf('estorno')).toBe('2026-10')

    for (let round = 0; round < 2; round += 1) {
      await t.sync()
      const rebuilt = await t.env.svc.rebuildCardStatements(t.env.ctx, { accountId: 'card' })
      expect(rebuilt).toMatchObject({ moved: 0, skipped: 1 })
      expect(t.keyOf('estorno')).toBe('2026-10')
    }
    expect(t.find('estorno').date).toEqual(day('2026-09-02'))
    expect(await t.openOf('2026-10')).toBe(25_000)
    expect(await t.used()).toBe(25_000)
    t.env.expectConsistent()
  })

  it('com a fatura atual também paga, vai para a seguinte', async () => {
    const t = setup()
    await t.run(t.entry('antiga', 'expense', 20_000, '2026-09-01'))
    await t.pay('2026-09', 20_000)
    await t.run(t.entry('atual', 'expense', 30_000, '2026-10-01'))
    await t.pay('2026-10', 30_000)
    await t.run(t.entry('estorno', 'refund', 5_000, '2026-09-02'))
    expect(t.keyOf('estorno')).toBe('2026-11')
  })

  it('reimportar não muda nada; desfazer devolve em aberto e usado', async () => {
    const t = setup()
    await t.run(t.entry('compra', 'expense', 80_000, '2026-10-01'))
    await t.sync()
    const first = await t.run(t.entry('estorno', 'refund', 10_000, '2026-10-02'))
    const before = t.env.txnsOf('card')

    const again = await t.run(t.entry('estorno', 'refund', 10_000, '2026-10-02'))
    expect(again).toMatchObject({ imported: 0, duplicates: 1 })
    expect(t.env.txnsOf('card')).toEqual(before)
    expect(await t.used()).toBe(70_000)

    const undone = await undoImportBatch(t.undoDeps, USER, { batchId: first.batchId! })
    expect(undone).toMatchObject({ status: 'UNDONE', kept: [] })
    expect(await t.openOf('2026-10')).toBe(80_000)
    expect(await t.used()).toBe(80_000)
    await t.sync()
    t.env.expectConsistent()
  })

  it('estorno em conta comum segue sem fatura', async () => {
    const t = setup()
    const result = await t.run(t.entry('conta', 'refund', 1_000, '2026-10-01', 'sintetico-conta'))
    expect(result.imported).toBe(1)
    expect(t.env.txnsOf('chk')[0]).toMatchObject({ kind: 'ADJUSTMENT', statementId: null })
    expect(t.env.statementsOf('chk')).toEqual([])
  })

  it('Flex: compra 50 e estorno 50 na fatura dão gasto 0', async () => {
    const t = setup()
    await t.run(
      t.entry('compra', 'expense', 5_000, '2026-10-01'),
      t.entry('estorno', 'refund', 5_000, '2026-10-02'),
    )
    await t.sync()
    const flex = t.env.txnsOf('card').map((txn) =>
      toFlexTx({
        ...txn,
        date: txn.date.toISOString().slice(0, 10),
        refundOf: null,
        accountType: 'CREDIT_CARD',
      }),
    )
    expect(flex.every((tx) => tx.kind === 'EXPENSE')).toBe(true)
    expect(flex.reduce((sum, tx) => sum + tx.amountCents, 0)).toBe(0)
  })
})

/** Sem crédito a favor: usado = soma do em aberto das faturas (parcelas futuras inclusas). */
describe('invariante do limite usado (FC2-EX-16)', () => {
  async function expectInvariant(env: CardsEnv) {
    const list = await env.svc.listStatements(env.ctx, 'card')
    const open = list.reduce((sum, row) => sum + row.open, 0)
    const usage = await env.svc.getCardUsage(env.ctx, 'card', 500_000)
    expect(usage.used).toBe(open)
    return usage.used
  }

  const adjustment = (t: ReturnType<typeof setup>, amount: number, tags: string[] = []) =>
    t.env.ledger.createTransaction(t.env.ctx, {
      accountId: 'card',
      kind: 'ADJUSTMENT',
      amount,
      date: day('2026-09-03'),
      description: 'sintetico-acerto',
      tags,
    })

  it('vale a cada passo de um cartão com todo tipo de lançamento', async () => {
    const t = setup()
    const { env } = t
    await env.ledger.runInTransaction(env.ctx, (uow) =>
      env.svc.recordOpeningDebt(env.ctx, uow, {
        accountId: 'card',
        amount: -12_000,
        date: day('2026-10-05'),
      }),
    )
    expect(await expectInvariant(env)).toBe(12_000)

    await env.svc.createCardPurchase(env.ctx, {
      accountId: 'card',
      amount: 30_000,
      installmentCount: 3,
      description: 'sintetico-parcelada',
      date: day('2026-10-02'),
    })
    expect(await expectInvariant(env)).toBe(42_000)

    await t.run(
      t.entry('compra', 'expense', 8_000, '2026-10-01'),
      t.entry('estorno', 'refund', 3_000, '2026-10-03'),
    )
    await t.sync()
    expect(await expectInvariant(env)).toBe(47_000)

    await env.ledger.createTransaction(env.ctx, {
      accountId: 'card',
      kind: 'EXPENSE',
      amount: 4_000,
      date: day('2026-11-03'),
      description: 'sintetico-assinatura',
      status: 'PLANNED',
      seriesId: 'sintetico-serie',
    })
    await t.sync()
    const planned = env.txnsOf('card').find((txn) => txn.seriesId === 'sintetico-serie')!
    expect(isUpcomingRecurrence(planned, day('2026-10-05'))).toBe(true)
    expect(await expectInvariant(env)).toBe(47_000)

    await adjustment(t, 90_000)
    await adjustment(t, -70_000)
    await adjustment(t, 6_000, ['estorno'])
    await t.sync()
    expect(await expectInvariant(env)).toBe(47_000)

    await t.pay('2026-10', 10_000)
    expect(await expectInvariant(env)).toBe(37_000)
    env.expectConsistent()
  })
})
