/**
 * View-model das ações da tela Cartões (FC2-F3-08): dados serializáveis para os sheets e corpos
 * das rotas. Sem I/O. Regras de dinheiro ficam nos use-cases; aqui só se monta o pedido.
 */
import { addMonthsToKey } from '@/server/modules/cards/domain/calendar'
import { overdraftWarning } from '@/server/modules/cards/domain/payment'
import type { CardOverview, PurchaseWithInstallments } from '@/server/modules/cards'

import { monthYear, statementTitle } from './cartoes-ui'

/** Kinds aceitos por `moveTransactionToStatement` e `refundCardTransaction`. */
const MOVABLE = ['EXPENSE', 'FEE', 'INTEREST', 'INCOME']
const REFUNDABLE = ['EXPENSE', 'FEE', 'INTEREST']

export interface PaymentSource {
  id: string
  name: string
  current: number
  overdraftLimit: number
}

export interface ActionStatement {
  id: string | null
  key: string
  title: string
  open: number
}

export interface ActionEntry {
  id: string
  title: string
  /** Módulo do valor, centavos. */
  amount: number
  statementKey: string
  canMove: boolean
  canRefund: boolean
  purchaseId: string | null
}

export interface ActionInstallment {
  number: number
  amount: number
  /** `AAAA-MM-DD` original. */
  date: string
}

export interface ActionPurchase {
  id: string
  description: string
  count: number
  /** Só as futuras e ainda não antecipadas. */
  advanceable: ActionInstallment[]
}

export interface ActionsData {
  today: string
  /** Contas de origem, da de maior saldo para a de menor (PJ por último). */
  sources: PaymentSource[]
  statements: ActionStatement[]
  entries: Record<string, ActionEntry>
  purchases: Record<string, ActionPurchase>
}

export interface SourceAccount {
  id: string
  name: string
  type: string
  isArchived: boolean
  overdraftLimit: number
  balance: { current: number }
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10)

export function paymentSources(accounts: readonly SourceAccount[]): PaymentSource[] {
  const business = (account: SourceAccount) => (account.type === 'BUSINESS' ? 1 : 0)
  return accounts
    .filter((account) => account.type !== 'CREDIT_CARD' && !account.isArchived)
    .sort((a, b) => business(a) - business(b) || b.balance.current - a.balance.current)
    .map(({ id, name, overdraftLimit, balance }) => ({
      id,
      name,
      overdraftLimit,
      current: balance.current,
    }))
}

export function buildActionsData(
  overview: CardOverview,
  accounts: readonly SourceAccount[],
  purchases: readonly PurchaseWithInstallments[],
): ActionsData {
  const today = isoDay(overview.today)
  const selected = overview.selected.statement

  const byKey = new Map<string, ActionStatement>()
  for (const s of [...overview.past, overview.current, ...overview.upcoming, selected]) {
    byKey.set(s.statementKey, {
      id: s.id,
      key: s.statementKey,
      title: statementTitle(s.dueDate, overview.today),
      open: s.open,
    })
  }
  // Faturas ainda sem registro que o use-case cria dentro da janela do ciclo.
  for (const delta of [1, 2]) {
    const key = addMonthsToKey(selected.statementKey, delta)
    if (!byKey.has(key)) {
      byKey.set(key, { id: null, key, title: `Fatura de ${monthYear(key)}`, open: 0 })
    }
  }

  const purchaseByTxn = new Map<string, string>()
  const purchaseViews: Record<string, ActionPurchase> = {}
  for (const purchase of purchases) {
    if (purchase.installmentCount < 2) continue
    for (const i of purchase.installments) purchaseByTxn.set(i.ledgerTransactionId, purchase.id)
    purchaseViews[purchase.id] = {
      id: purchase.id,
      description: purchase.description,
      count: purchase.installmentCount,
      advanceable: purchase.installments
        .filter((i) => i.advanceId === null && isoDay(i.originalDate) > today)
        .sort((a, b) => a.installmentNumber - b.installmentNumber)
        .map((i) => ({
          number: i.installmentNumber,
          amount: i.originalAmount,
          date: isoDay(i.originalDate),
        })),
    }
  }

  const entries: Record<string, ActionEntry> = {}
  for (const { txn } of overview.selected.items) {
    const canMove = MOVABLE.includes(txn.kind)
    const canRefund = REFUNDABLE.includes(txn.kind) && txn.amount < 0
    const purchaseId = purchaseByTxn.get(txn.id) ?? null
    if (!canMove && !canRefund && !purchaseId) continue
    entries[txn.id] = {
      id: txn.id,
      title: txn.description,
      amount: Math.abs(txn.amount),
      statementKey: selected.statementKey,
      canMove,
      canRefund,
      purchaseId,
    }
  }

  return {
    today,
    sources: paymentSources(accounts),
    statements: [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key)),
    entries,
    purchases: purchaseViews,
  }
}

/** `0` quando o campo não tem valor utilizável. */
export const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)

export function payBody(input: { sourceAccountId: string; amount: number; date: string }) {
  return input.sourceAccountId && input.amount > 0 && isDay(input.date) ? input : null
}

/** A de maior saldo que cubra o valor (conta PJ só se nenhuma outra cobrir); senão a de maior saldo. */
export function defaultSource(
  sources: readonly PaymentSource[],
  amount: number,
): PaymentSource | undefined {
  return (
    sources.find((s) => s.current >= amount) ??
    [...sources].sort((a, b) => b.current - a.current)[0]
  )
}

/** Aviso e bloqueio do cheque especial (domínio `overdraftWarning`; a tela bloqueia o excesso). */
export function payCheck(source: PaymentSource, amount: number) {
  const warning = overdraftWarning(source, amount)
  return { ...warning, blocked: amount > 0 && warning.excessAfter > 0 }
}

export function refundBody(input: { amount: number; date: string; statementKey: string }) {
  if (input.amount <= 0 || !isDay(input.date)) return null
  const { statementKey, ...rest } = input
  return statementKey ? { ...rest, statementKey } : rest
}

export function advanceBody(input: {
  numbers: number[]
  date: string
  /** `null`: o que está no campo de desconto é ilegível. */
  discountCents: number | null
}) {
  const { discountCents } = input
  if (input.numbers.length === 0 || !isDay(input.date) || discountCents === null) return null
  return {
    installmentNumbers: [...input.numbers].sort((a, b) => a - b),
    date: input.date,
    discountAmount: discountCents,
  }
}

/** Soma só de exibição das parcelas marcadas; o valor gravado vem do use-case. */
export function selectedTotal(purchase: ActionPurchase, numbers: readonly number[]): number {
  return purchase.advanceable
    .filter((i) => numbers.includes(i.number))
    .reduce((sum, i) => sum + i.amount, 0)
}

/** Sem resposta não dá para saber se gravou: pedir conferência evita lançar em dobro. */
export function errorMessage(result: { status: number; error: string }): string {
  return result.status === 0
    ? 'Sem resposta do servidor. Confira a fatura antes de tentar de novo.'
    : result.error
}

/** Trava contra duplo toque: enquanto `task` roda, novas chamadas são ignoradas. */
export function singleFlight() {
  let running = false
  return async (task: () => Promise<void>): Promise<boolean> => {
    if (running) return false
    running = true
    try {
      await task()
      return true
    } finally {
      running = false
    }
  }
}
