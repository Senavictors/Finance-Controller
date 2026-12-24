/**
 * Ambiente em memória da captura: ledger e cartões reais (de `makeCardsEnv`) e leitores falsos.
 * Dados sintéticos. "Hoje" começa em 2026-10-05.
 */
import { vi } from 'vitest'
import { makeCardsEnv, OTHER_USER, USER } from '@/server/modules/cards/application/test-helpers'
import type { CycleSettings } from '../domain/cycle'
import { createCaptureService } from './capture-service'
import type {
  CaptureAccount,
  CaptureCategory,
  CaptureDeps,
  CaptureInput,
  CaptureMerchantsPort,
} from './ports'

export { OTHER_USER, USER }

export const REQUEST_ID = '11111111-1111-4111-8111-111111111111'
export const OTHER_REQUEST_ID = '22222222-2222-4222-8222-222222222222'

export const noon = (day: string) => new Date(`${day}T12:00:00.000Z`)

export function draft(overrides: Partial<CaptureInput> = {}): CaptureInput {
  return {
    clientRequestId: REQUEST_ID,
    kind: 'EXPENSE',
    isRefund: false,
    amountCents: 4290,
    installments: null,
    description: 'Compra de teste',
    accountId: 'chk',
    toAccountId: null,
    categoryId: null,
    date: noon('2026-10-05'),
    tags: [],
    source: 'QUICKADD',
    userLockedFields: [],
    ...overrides,
  }
}

export function makeCaptureEnv() {
  const env = makeCardsEnv()
  // `createdAt` dos lançamentos segue o relógio do ambiente (o padrão do repositório é fixo).
  Object.assign(env.ledgerRepo, { now: env.clock })

  let elapsedMs = 0
  const settings: { value: CycleSettings } = { value: { mode: 'CALENDAR_MONTH' } }
  const merchants = {
    resolve: vi.fn<CaptureMerchantsPort['resolve']>(async () => null),
    refresh: vi.fn<CaptureMerchantsPort['refresh']>(async () => {}),
  }

  const category = (
    id: string,
    type: CaptureCategory['type'],
    userId = USER,
    isArchived = false,
  ) => ({ id, userId, name: id, type, icon: null, colorKey: null, parentId: null, isArchived })
  const categories = [
    category('food', 'EXPENSE'),
    category('pay', 'INCOME'),
    category('gone', 'EXPENSE', USER, true),
    category('foreign', 'EXPENSE', OTHER_USER),
  ]

  const accountsOf = (userId: string): CaptureAccount[] =>
    [...env.cardsRepo.accounts.values()]
      .filter((a) => a.userId === userId)
      .map((a) => ({ ...a, issuerKey: a.id === 'card' ? 'emissor' : null }))

  const deps: CaptureDeps = {
    ledger: env.ledger,
    cards: env.svc && {
      createCardPurchase: env.svc.createCardPurchase,
      deleteCardPurchase: env.svc.deleteCardPurchase,
    },
    accounts: {
      listByUser: async (userId) => accountsOf(userId),
      findById: async (userId, id) => accountsOf(userId).find((a) => a.id === id) ?? null,
    },
    categories: {
      listByUser: async (userId) => categories.filter((c) => c.userId === userId),
      findById: async (userId, id) =>
        categories.find((c) => c.userId === userId && c.id === id) ?? null,
    },
    purchases: {
      async findByTransaction(userId, transactionId) {
        const found = [...env.cardsRepo.installments.values()].find(
          (i) => i.ledgerTransactionId === transactionId,
        )
        if (!found) return null
        const purchase = await env.cardsRepo.findPurchase(userId, found.purchaseId)
        if (!purchase) return null
        return {
          purchaseId: purchase.id,
          transactionIds: purchase.installments.map((i) => i.ledgerTransactionId),
        }
      },
    },
    history: {
      async findLastCaptureAccountId(userId) {
        const rows = [...env.ledgerRepo.txns.values()].filter(
          (t) => t.userId === userId && (t.source === 'MANUAL' || t.source === 'QUICKADD'),
        )
        const spends = rows.filter((t) => t.kind === 'EXPENSE' || t.kind === 'INCOME')
        return spends.at(-1)?.accountId ?? null
      },
    },
    cycleSettings: { read: async () => settings.value },
    merchants,
    clock: () => new Date(env.clock().getTime() + elapsedMs),
  }

  return {
    ...env,
    deps,
    capture: createCaptureService(deps),
    merchants,
    settings,
    /** Passa tempo só para o relógio da captura. */
    advance: (ms: number) => {
      elapsedMs += ms
    },
    cleared: (accountId: string) => env.ledgerRepo.balances.get(accountId)?.balanceCleared ?? 0,
  }
}
