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
function setup(today = '2026-10-05') {
  const env = makeCardsEnv({ today })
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
      listEntries: async () => [],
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
      date: day(today),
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

  it('com a fatura atual também paga, entra nela mesmo assim', async () => {
    const t = setup()
    await t.run(t.entry('antiga', 'expense', 20_000, '2026-09-01'))
    await t.pay('2026-09', 20_000)
    await t.run(t.entry('atual', 'expense', 30_000, '2026-10-01'))
    await t.pay('2026-10', 30_000)
    await t.run(t.entry('estorno', 'refund', 5_000, '2026-09-02'))
    expect(t.keyOf('estorno')).toBe('2026-10')
    expect(await t.used()).toBe(0)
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

  describe('recálculo com mudança de fechamento, em uma passada', () => {
    const rebuild = (t: ReturnType<typeof setup>) =>
      t.env.svc.rebuildCardStatements(t.env.ctx, { accountId: 'card' })
    const close = (t: ReturnType<typeof setup>, closingDay: number) =>
      Object.assign(t.env.cardsRepo.accounts.get('card')!, { closingDay })
    const openTotal = async (t: ReturnType<typeof setup>) =>
      (await t.env.svc.listStatements(t.env.ctx, 'card')).reduce((sum, row) => sum + row.open, 0)

    it.each([
      [3, '2026-09-08'],
      [25, '2026-09-08'],
      [28, '2026-09-08'],
    ])('10 -> %i, estorno em %s: acompanha a compra', async (closingDay, refundDate) => {
      const t = setup()
      await t.run(
        t.entry('compra', 'expense', 30_000, '2026-09-05'),
        t.entry('estorno', 'refund', 10_000, refundDate),
      )
      await t.sync()
      expect(t.keyOf('estorno')).toBe('2026-09')
      close(t, closingDay)

      await rebuild(t)
      expect(t.keyOf('estorno')).toBe(t.keyOf('compra'))
      expect(await openTotal(t)).toBe(20_000)
      expect(await t.used()).toBe(20_000)

      const after = [t.env.txnsOf('card'), t.env.statementsOf('card')]
      expect(await rebuild(t)).toMatchObject({ moved: 0, statementsRemoved: 0 })
      expect([t.env.txnsOf('card'), t.env.statementsOf('card')]).toEqual(after)

      await t.pay(t.keyOf('compra')!, 20_000)
      await t.run(t.entry('nova', 'expense', 5_000, '2026-10-05'))
      await t.sync()
      expect(await t.used()).toBe(5_000)
      expect(await openTotal(t)).toBe(5_000)
      t.env.expectConsistent()
    })
    it('ciclo da data do estorno fica sem cobrança: vai para a aberta atual e abate lá', async () => {
      const t = setup()
      await t.run(
        t.entry('compra', 'expense', 30_000, '2026-09-05'),
        t.entry('estorno', 'refund', 10_000, '2026-09-02'),
      )
      await t.sync()
      close(t, 3)

      await rebuild(t)
      expect(t.keyOf('compra')).toBe('2026-10')
      expect(t.keyOf('estorno')).toBe('2026-11')
      expect(await t.used()).toBe(20_000)
      const after = [t.env.txnsOf('card'), t.env.statementsOf('card')]
      expect(await rebuild(t)).toMatchObject({ moved: 0, skipped: 1 })
      expect([t.env.txnsOf('card'), t.env.statementsOf('card')]).toEqual(after)

      await t.pay('2026-10', 30_000)
      await t.run(t.entry('nova', 'expense', 15_000, '2026-10-05'))
      await t.sync()
      expect(await t.used()).toBe(5_000)
      expect(await openTotal(t)).toBe(5_000)
      t.env.expectConsistent()
    })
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

describe('ciclo fechado sem cobrança e data futura (FC2-EX-16)', () => {
  async function blocked(t: ReturnType<typeof setup>, refundDate = '2026-06-02') {
    await t.run(t.entry('compra', 'expense', 30_000, '2026-10-01'))
    await t.sync()
    await t.run(t.entry('estorno', 'refund', 10_000, refundDate))
  }

  it('sem fatura do ciclo: entra na aberta, sem criar fatura vazia, e não abate para sempre', async () => {
    const t = setup()
    await blocked(t)
    expect(t.keyOf('estorno')).toBe('2026-10')
    expect(t.env.statementsOf('card').map((row) => row.statementKey)).toEqual(['2026-10'])
    expect(await t.openOf('2026-10')).toBe(20_000)
    expect(await t.used()).toBe(20_000)

    await t.pay('2026-10', 20_000)
    await t.run(t.entry('nova', 'expense', 50_000, '2026-10-05'))
    await t.sync()
    expect(await t.openOf('2026-10')).toBe(50_000)
    expect(await t.used()).toBe(50_000)
    t.env.expectConsistent()
  })

  it('fatura vazia já gravada no ciclo fechado não recebe o estorno', async () => {
    const t = setup()
    await t.run(t.entry('velha', 'expense', 1_000, '2026-06-01'))
    await t.sync()
    await t.env.ledger.deleteTransaction(t.env.ctx, t.find('velha').id)
    await blocked(t)
    expect(t.keyOf('estorno')).toBe('2026-10')
    expect(await t.used()).toBe(20_000)
  })

  it('cobrança do ciclo fechado ainda sem fatura mantém o estorno no ciclo dele', async () => {
    const t = setup()
    await t.run(t.entry('velha', 'expense', 30_000, '2026-06-01'))
    await t.run(t.entry('estorno', 'refund', 10_000, '2026-06-02'))
    expect(t.keyOf('estorno')).toBe('2026-06')
    await t.sync()
    expect(await t.openOf('2026-06')).toBe(20_000)
    expect(await t.used()).toBe(20_000)
  })

  it('estorno listado antes da compra no mesmo lote fica no ciclo dela', async () => {
    const t = setup()
    await t.run(
      t.entry('estorno', 'refund', 10_000, '2026-06-02'),
      t.entry('velha', 'expense', 30_000, '2026-06-01'),
    )
    expect(t.keyOf('estorno')).toBe('2026-06')
  })

  it('data futura entra na fatura aberta atual', async () => {
    const t = setup()
    await blocked(t, '2026-12-02')
    expect(t.keyOf('estorno')).toBe('2026-10')
    expect(await t.used()).toBe(20_000)
  })

  it('o recálculo não devolve o estorno desviado ao ciclo vazio nem ao futuro', async () => {
    const t = setup()
    await blocked(t)
    await t.run(t.entry('futuro', 'refund', 1_000, '2026-12-02'))
    const rebuilt = await t.env.svc.rebuildCardStatements(t.env.ctx, { accountId: 'card' })
    expect(rebuilt).toMatchObject({ moved: 0, skipped: 2 })
    expect([t.keyOf('estorno'), t.keyOf('futuro')]).toEqual(['2026-10', '2026-10'])
    expect(await t.used()).toBe(19_000)
    t.env.expectConsistent()
  })

  it('cartão sem ciclo: fica sem fatura, não abate e a importação avisa', async () => {
    const t = setup()
    const deps: ImportDeps = {
      ...t.deps,
      accounts: {
        ...t.deps.accounts,
        list: async () => [{ id: 'loose', name: 'sintetico-solto', isArchived: false }],
      },
    }
    const result = await importEntries(
      deps,
      { userId: USER },
      {
        source: 'sintetico',
        entries: [t.entry('solto', 'refund', 1_000, '2026-10-01', 'sintetico-solto')],
      },
    )
    expect(result.imported).toBe(1)
    expect(result.issues).toEqual([
      expect.objectContaining({ externalId: 'solto', warning: 'CARD_NOT_CONFIGURED' }),
    ])
    expect(t.env.txnsOf('loose')[0]!.statementId).toBeNull()
  })
})

/** Sem crédito a favor: usado = soma do em aberto das faturas (parcelas futuras inclusas). */
describe('invariante do limite usado (FC2-EX-16)', () => {
  const TIGHT = 20_000

  /** Todos os cartões, com limite folgado e apertado. Devolve o usado de cada um. */
  async function expectInvariant(env: CardsEnv) {
    const used: number[] = []
    for (const card of ['card', 'card2']) {
      const list = await env.svc.listStatements(env.ctx, card)
      const open = list.reduce((sum, row) => sum + row.open, 0)
      const ample = await env.svc.getCardUsage(env.ctx, card, 10_000_000)
      expect({ card, used: ample.used, excess: ample.excess }).toEqual({
        card,
        used: open,
        excess: 0,
      })
      const tight = await env.svc.getCardUsage(env.ctx, card, TIGHT)
      expect({ card, used: tight.used, excess: tight.excess }).toEqual({
        card,
        used: Math.min(open, TIGHT),
        excess: Math.max(0, open - TIGHT),
      })
      used.push(open)
    }
    return used
  }

  const raw = (
    t: ReturnType<typeof setup>,
    amount: number,
    date: string,
    description: string,
    tags: string[] = [],
  ) =>
    t.env.ledger.createTransaction(t.env.ctx, {
      accountId: 'card',
      kind: 'ADJUSTMENT',
      amount,
      date: day(date),
      description,
      tags,
    })

  it('vale a cada passo, em dois cartões com todo tipo de lançamento', async () => {
    const t = setup()
    const { env } = t
    await env.ledger.runInTransaction(env.ctx, (uow) =>
      env.svc.recordOpeningDebt(env.ctx, uow, {
        accountId: 'card',
        amount: -12_000,
        date: day('2026-10-05'),
      }),
    )
    expect(await expectInvariant(env)).toEqual([12_000, 0])

    // parcelas futuras em 3 meses, em cada cartão
    for (const [accountId, amount] of [
      ['card', 40_000],
      ['card2', 9_000],
    ] as const) {
      await env.svc.createCardPurchase(env.ctx, {
        accountId,
        amount,
        installmentCount: 4,
        description: 'sintetico-parcelada',
        date: day('2026-10-02'),
      })
    }
    expect(await expectInvariant(env)).toEqual([52_000, 9_000])

    // fatura atrasada (várias em aberto)
    await t.run(t.entry('atrasada', 'expense', 7_000, '2026-09-01'))
    await t.run(
      t.entry('compra', 'expense', 8_000, '2026-10-01'),
      t.entry('estorno', 'refund', 3_000, '2026-10-03'),
    )
    await t.sync()
    expect(await expectInvariant(env)).toEqual([64_000, 9_000])

    // assinatura prevista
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
    expect(await expectInvariant(env)).toEqual([64_000, 9_000])

    // acertos ±, estorno antigo e pagamento gravado como crédito, todos sem fatura
    await raw(t, 90_000, '2026-09-03', 'sintetico-acerto')
    await raw(t, -70_000, '2026-09-03', 'sintetico-acerto')
    await raw(t, 6_000, '2026-09-03', 'sintetico-estorno-antigo', ['estorno'])
    await raw(t, 5_000, '2026-10-02', 'Pagamento recebido')
    await t.run(t.entry('credito', 'refund', 2_000, '2026-10-02'))
    await t.sync()
    expect(await expectInvariant(env)).toEqual([62_000, 9_000])

    // estorno em ciclo sem fatura e com data futura
    await t.run(t.entry('sem-fatura', 'refund', 1_000, '2026-05-02'))
    await t.run(t.entry('futuro', 'refund', 1_000, '2027-03-02'))
    expect([t.keyOf('sem-fatura'), t.keyOf('futuro')]).toEqual(['2026-10', '2026-10'])
    expect(await expectInvariant(env)).toEqual([60_000, 9_000])

    // ciclo pago
    await t.pay('2026-09', 7_000)
    expect(await expectInvariant(env)).toEqual([53_000, 9_000])
    await t.run(t.entry('pago', 'refund', 1_000, '2026-09-02'))
    expect(t.keyOf('pago')).toBe('2026-10')
    expect(await expectInvariant(env)).toEqual([52_000, 9_000])

    // pagamento parcial
    await t.pay('2026-10', 10_000)
    expect(await expectInvariant(env)).toEqual([42_000, 9_000])
    env.expectConsistent()
  })
})

/** Cartão fecha dia 28, hoje 24/12: o ciclo corrente é a `2027-01` (29/11 a 28/12). */
describe('estorno desviado entra sempre no ciclo corrente (FC2-EX-16)', () => {
  /** Usado e soma do em aberto, que têm de ser iguais. */
  async function usedAndOpen(t: ReturnType<typeof setup>) {
    await t.sync()
    const list = await t.env.svc.listStatements(t.env.ctx, 'card')
    return [await t.used(), list.reduce((sum, row) => sum + row.open, 0)]
  }
  const current = async (t: ReturnType<typeof setup>) =>
    (await t.env.svc.listStatements(t.env.ctx, 'card')).find(
      (row) => row.statementKey === '2027-01',
    )

  async function start(earlyPayment: boolean) {
    const t = setup('2026-12-24')
    Object.assign(t.env.cardsRepo.accounts.get('card')!, { closingDay: 28 })
    await t.run(t.entry('antiga', 'expense', 20_000, '2026-10-15'))
    await t.pay('2026-11', 20_000)
    expect(await usedAndOpen(t)).toEqual([0, 0])
    await t.run(
      t.entry('compra', 'expense', 80_000, '2026-12-01'),
      t.entry('estorno', 'refund', 10_000, '2026-12-02'),
    )
    expect(await usedAndOpen(t)).toEqual([70_000, 70_000])
    if (earlyPayment) {
      await t.pay('2027-01', 70_000)
      expect(await usedAndOpen(t)).toEqual([0, 0])
    }
    await t.run(t.entry('pago', 'refund', 5_000, '2026-10-15'))
    expect(t.keyOf('pago')).toBe('2027-01')
    return t
  }

  it('com pagamento antecipado: a sobra é crédito da própria fatura e abate a compra nova', async () => {
    const t = await start(true)
    expect(await current(t)).toMatchObject({
      total: 65_000,
      paid: 70_000,
      open: 0,
      creditBalance: 5_000,
    })
    expect(await usedAndOpen(t)).toEqual([0, 0])
    await t.run(t.entry('nova', 'expense', 30_000, '2026-12-20'))
    expect(await usedAndOpen(t)).toEqual([25_000, 25_000])
    expect(await current(t)).toMatchObject({ total: 95_000, paid: 70_000, open: 25_000 })
    t.env.expectConsistent()
  })

  it('sem pagamento antecipado: em aberto e usado iguais a cada passo', async () => {
    const t = await start(false)
    expect(await usedAndOpen(t)).toEqual([65_000, 65_000])
    await t.run(t.entry('nova', 'expense', 30_000, '2026-12-20'))
    expect(await usedAndOpen(t)).toEqual([95_000, 95_000])
    t.env.expectConsistent()
  })

  it('data futura entra no ciclo corrente, mesmo pago', async () => {
    const t = await start(true)
    await t.run(t.entry('futuro', 'refund', 1_000, '2027-03-02'))
    expect(t.keyOf('futuro')).toBe('2027-01')
    expect(await usedAndOpen(t)).toEqual([0, 0])
  })

  it('o recálculo, em uma ou duas passadas, não leva o estorno a fatura futura', async () => {
    const t = await start(true)
    await t.run(t.entry('nova', 'expense', 30_000, '2026-12-20'))
    await t.sync()
    for (let round = 0; round < 2; round += 1) {
      await t.env.svc.rebuildCardStatements(t.env.ctx, { accountId: 'card' })
      expect(t.keyOf('pago')).toBe('2027-01')
      expect(await usedAndOpen(t)).toEqual([25_000, 25_000])
    }
    t.env.expectConsistent()
  })

  it('o recálculo traz para a corrente paga um estorno parado em fatura futura vazia', async () => {
    const t = await start(true)
    await t.run(t.entry('adiante', 'expense', 1_000, '2027-01-02'))
    await t.sync()
    const next = t.env.statementByKey('card', '2027-02')
    await t.env.ledger.runInTransaction(t.env.ctx, (uow) =>
      uow.setTransactionLinks(
        t.find('pago').id,
        { statementId: next.id, statementKey: next.statementKey },
        { actor: 'SYSTEM' },
      ),
    )
    await t.env.ledger.deleteTransaction(t.env.ctx, t.find('adiante').id)
    for (let round = 0; round < 2; round += 1) {
      await t.env.svc.rebuildCardStatements(t.env.ctx, { accountId: 'card' })
      expect(t.keyOf('pago')).toBe('2027-01')
      expect(await usedAndOpen(t)).toEqual([0, 0])
    }
    t.env.expectConsistent()
  })
})
