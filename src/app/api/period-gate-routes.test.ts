import { describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

import { accountRoute } from '@/server/modules/accounts/http/route'
import { captureRoute } from '@/server/modules/capture/http/route'
import { cardsRoute } from '@/server/modules/cards/http/route'
import { debtsRoute } from '@/server/modules/debts/http/route'
import { goalsRoute } from '@/server/modules/goals/http/route'
import { incomeRoute } from '@/server/modules/income/http/route'
import { createLedgerService, createReconciliationService } from '@/server/modules/ledger'
import {
  InMemoryLedgerRepository,
  InMemoryReconciliationRepository,
  USER,
  day,
} from '@/server/modules/ledger/testing'
import { recurringRoute } from '@/server/modules/recurring/http/route'

const header = vi.hoisted(() => ({ value: null as string | null }))
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers(header.value ? { 'x-permitir-periodo-conferido': header.value } : {}),
}))
vi.mock('@/server/auth', async (original) => ({
  ...(await original<object>()),
  requireAuth: async () => ({ userId: 'user-1' }),
}))

type Route = (handler: () => Promise<NextResponse>) => Promise<NextResponse>

const routes = Object.entries({
  accountRoute,
  captureRoute,
  cardsRoute,
  debtsRoute,
  goalsRoute,
  incomeRoute,
  recurringRoute,
}) as unknown as Array<[string, Route]>

async function conferredHandler() {
  const repo = new InMemoryLedgerRepository()
  repo.addAccount({ id: 'acc-a', userId: USER, type: 'CHECKING', name: 'sintetico-conta' })
  let seq = 0
  const deps = {
    repo,
    clock: () => new Date('2026-10-05T12:00:00.000Z'),
    uuid: () => `sintetico-uuid-${++seq}`,
  }
  const recon = createReconciliationService({
    ...deps,
    reconciliations: new InMemoryReconciliationRepository(repo),
  })
  await recon.reconcileAccount(
    { userId: USER },
    { accountId: 'acc-a', asOfDate: day('2026-09-20'), bankBalance: 0, createAdjustment: true },
  )
  const ledger = createLedgerService(deps)
  return async () => {
    await ledger.createTransaction(
      { userId: USER },
      {
        accountId: 'acc-a',
        kind: 'EXPENSE',
        amount: 500,
        date: day('2026-09-15'),
        description: 'sintetico-gasto',
      },
    )
    return NextResponse.json({ ok: true }, { status: 201 })
  }
}

describe('trava por período nas rotas', () => {
  it.each(routes)('%s: 409 com code; o cabeçalho libera e informa', async (_name, route) => {
    const handler = await conferredHandler()
    header.value = null
    const refused = await route(handler)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'LEDGER_RECONCILED_PERIOD' })
    header.value = 'true'
    const released = await route(handler)
    expect(released.status).toBe(201)
    expect(await released.json()).toMatchObject({
      ok: true,
      periodoConferido: [{ reconciledUntil: '2026-09-20', differenceCents: -500 }],
    })
  })
})
