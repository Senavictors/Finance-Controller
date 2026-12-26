/**
 * FC2-EX-13: assinatura cuja data chegou sem cobrança não pode contar duas vezes quando a
 * cobrança real chega. Ledger e cartões reais em memória; dados sintéticos.
 */
import { describe, expect, it } from 'vitest'
import { importEntries } from '@/server/modules/imports/application/import-entries'
import type { ImportDeps } from '@/server/modules/imports/application/ports'
import {
  adoptOccurrence,
  applyMatch,
  createSeries,
  matchIncomingTransaction,
  runDailyJob,
  type CreateSeriesInput,
  type RecurringDeps,
} from '@/server/modules/recurring'
import { InMemorySeriesRepository } from '@/server/modules/recurring/infra/in-memory-series-repository'
import { createCaptureService } from './capture-service'
import { draft, makeCaptureEnv, noon, REQUEST_ID, USER } from './test-helpers'

const NAME = 'sintetico-assinatura'

async function setup(series: Partial<CreateSeriesInput> = {}) {
  const env = makeCaptureEnv()
  const repo = new InMemorySeriesRepository(env.clock)
  for (const account of env.ledgerRepo.accounts.values()) repo.accounts.set(account.id, account)
  // Parcela de compra é dependente: o lançamento não pode ser apagado pelo matching.
  repo.hasDependents = async (ids) =>
    [...env.cardsRepo.installments.values()].some((i) => ids.includes(i.ledgerTransactionId))
  let seq = 0
  const recurring: RecurringDeps = {
    repo,
    ledger: env.ledger,
    clock: env.clock,
    newId: () => `sintetico-serie-${++seq}`,
  }
  const create = () =>
    createSeries(
      USER,
      {
        kind: 'SUBSCRIPTION',
        name: NAME,
        accountId: 'card',
        amount: 6_000,
        dayOfMonth: 8,
        dtstart: '2026-10-08',
        ...series,
      },
      recurring,
    )
  await create()
  const capture = createCaptureService({
    ...env.deps,
    matchPlanned: (userId, id) => matchIncomingTransaction(userId, id, recurring),
    adoptOccurrence: (userId, id) => adoptOccurrence(userId, id, recurring),
  })
  /** A data chega e a sincronização do cartão promove a ocorrência sem cobrança. */
  const arrive = async (day = '2026-10-08') => {
    env.setNow(day)
    await env.svc.syncCardStatuses(env.ctx)
  }
  const october = (accountId = 'card') =>
    env.txnsOf(accountId).filter((t) => t.date.toISOString() < '2026-11')
  const openCents = async () => {
    await env.svc.syncCardStatuses(env.ctx)
    return env.statementsOf('card')[0]!.totalAmount
  }
  const importCharge = async (cents = 6_000, externalId = 'sintetico-1') => {
    const deps: ImportDeps = {
      ledger: env.ledger,
      createRefund: (userId, input) => env.svc.createImportedRefund({ userId }, input),
      matchPlanned: (userId, id) => matchIncomingTransaction(userId, id, recurring),
      accounts: {
        list: async () => [{ id: 'card', name: 'sintetico-cartao', isArchived: false }],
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
        create: async () => ({
          id: 'sintetico-lote',
          status: 'PENDING',
          newCount: 0,
          duplicateCount: 0,
        }),
        finish: async () => {},
        listEntries: async () => [],
        existingHashes: async () => new Set(),
        listRecent: async () => [],
      },
    }
    return importEntries(
      deps,
      { userId: USER },
      {
        source: 'sintetico-fatura',
        entries: [
          {
            externalId,
            date: '2026-10-08',
            amountCents: cents,
            kind: 'expense',
            account: 'sintetico-cartao',
            description: NAME,
          },
        ],
      },
    )
  }
  const cardCharge = (over = {}) =>
    capture.createFromDraft(
      USER,
      draft({
        accountId: 'card',
        amountCents: 6_000,
        description: NAME,
        date: noon('2026-10-08'),
        ...over,
      }),
    )
  return {
    env,
    recurring,
    repo,
    capture,
    create,
    arrive,
    october,
    openCents,
    importCharge,
    cardCharge,
  }
}

describe('cobrança real importada depois da data da assinatura', () => {
  it('casa com a ocorrência pendente: um lançamento, fatura conta 60', async () => {
    const t = await setup()
    await t.arrive()
    expect(t.october()).toMatchObject([{ status: 'PENDING', amount: -6_000 }])

    expect((await t.importCharge()).matchedPlanned).toBe(1)

    expect(t.october()).toMatchObject([
      { status: 'CLEARED', amount: -6_000, seriesId: 'sintetico-serie-1' },
    ])
    expect(await t.openCents()).toBe(6_000)
    t.env.expectConsistent()
  })

  it('casa também depois que a fatura fechou (CLEARED sem cobrança)', async () => {
    const t = await setup()
    await t.arrive('2026-10-12')
    expect(t.october()).toMatchObject([{ status: 'CLEARED' }])
    expect((await t.importCharge()).matchedPlanned).toBe(1)
    expect(t.october()).toHaveLength(1)
  })

  it('valor dentro da tolerância casa e fica com o real; fora não casa', async () => {
    const inside = await setup()
    await inside.arrive()
    await inside.importCharge(6_300)
    expect(inside.october()).toMatchObject([{ amount: -6_300 }])

    const outside = await setup({ name: 'sintetico-outro-nome' })
    await outside.arrive()
    const result = await outside.importCharge(9_000)
    expect(result.matchedPlanned).toBe(0)
    expect(outside.october().map((x) => x.amount)).toEqual([-6_000, -9_000])
  })

  it('duas ocorrências candidatas: não funde sozinho, e o dono resolve', async () => {
    const t = await setup()
    await t.create()
    await t.arrive()
    const result = await t.importCharge()
    expect(result.matchedPlanned).toBe(0)
    expect(result.pendingMatches[0]!.candidates).toHaveLength(2)
    expect(t.october()).toHaveLength(3)

    await applyMatch(
      USER,
      {
        incomingId: result.pendingMatches[0]!.transactionId,
        plannedId: result.pendingMatches[0]!.candidates[0]!.id,
      },
      t.recurring,
    )
    expect(t.october()).toHaveLength(2)
  })

  it('duas cobranças reais não casam com a mesma ocorrência', async () => {
    const t = await setup()
    await t.arrive()
    await t.importCharge(6_000, 'sintetico-1')
    expect((await t.importCharge(6_000, 'sintetico-2')).matchedPlanned).toBe(0)
    expect(t.october()).toHaveLength(2)
  })

  it('ocorrência conciliada não é alterada', async () => {
    const t = await setup()
    await t.arrive('2026-10-12')
    const [occurrence] = t.october()
    await t.env.ledger.changeTransactionStatus(t.env.ctx, occurrence!.id, 'RECONCILED')
    expect((await t.importCharge(6_300)).matchedPlanned).toBe(0)
    expect(t.env.ledgerRepo.txns.get(occurrence!.id)).toMatchObject({
      status: 'RECONCILED',
      amount: -6_000,
    })
  })

  it('confirmação automática continua sem duplicar', async () => {
    const t = await setup({ autoConfirm: true })
    t.env.setNow('2026-10-08')
    await runDailyJob(t.recurring)
    await t.arrive()
    expect((await t.importCharge()).matchedPlanned).toBe(1)
    expect(t.october()).toHaveLength(1)
  })
})

describe('cobrança real por captura', () => {
  it('compra à vista no cartão assume a ocorrência, e desfazer devolve o previsto', async () => {
    const t = await setup()
    await t.arrive()
    const result = await t.cardCharge({ amountCents: 6_300 })

    expect(result.match).toEqual({ confirmedPlanned: true, candidates: [] })
    expect(t.october()).toMatchObject([
      {
        id: result.transactionIds[0],
        amount: -6_300,
        seriesId: 'sintetico-serie-1',
        occurrenceKey: 'sintetico-serie-1:2026-10-08',
      },
    ])
    expect(await t.openCents()).toBe(6_300)
    expect((await t.cardCharge({ amountCents: 6_300 })).duplicate).toBe(true)
    expect(t.october()).toHaveLength(1)

    await t.capture.undoCapture(USER, REQUEST_ID)
    expect(t.october()).toMatchObject([
      { status: 'PLANNED', seriesId: 'sintetico-serie-1', source: 'RECURRING' },
    ])
    expect(t.env.cardsRepo.installments.size).toBe(0)
  })

  it('duas candidatas: a compra fica e nada é fundido', async () => {
    const t = await setup()
    await t.create()
    await t.arrive()
    const result = await t.cardCharge()
    expect(result.match).toMatchObject({ confirmedPlanned: false })
    expect(result.match!.candidates).toHaveLength(2)
    expect(t.october()).toHaveLength(3)
  })

  it('conta corrente: a despesa casa com a ocorrência', async () => {
    const t = await setup({ accountId: 'chk' })
    t.env.setNow('2026-10-08')
    const result = await t.cardCharge({ accountId: 'chk' })
    expect(result.match).toMatchObject({ confirmedPlanned: true })
    expect(t.october('chk')).toMatchObject([{ status: 'CLEARED', amount: -6_000 }])
  })
})
