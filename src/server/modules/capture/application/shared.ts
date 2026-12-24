import { requestAlias } from '@/server/modules/ledger'
import { getStatementCycle, getStatementCycleByKey, isCardsError } from '@/server/modules/cards'
import { LedgerError, type LedgerTxn } from '@/server/modules/ledger'
import { todayInBusinessZone } from '@/lib/period'
import { getCycleBounds, type CycleBounds } from '../domain/cycle'
import { CaptureError } from '../domain/errors'
import type { CaptureAccount, CaptureDeps, CaptureDraftInput, CaptureResult } from './ports'

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `occurrenceKey` do lançamento (perna de saída ou 1ª parcela) criado por uma captura. */
export const captureKey = (clientRequestId: string) => `capture:${clientRequestId}`

export const isoDay = (date: Date) => date.toISOString().slice(0, 10)
export const noonUtc = (day: string) => new Date(`${day}T12:00:00.000Z`)
export const todayOf = (deps: Pick<CaptureDeps, 'clock'>) => todayInBusinessZone(deps.clock())

export async function findCaptured(
  deps: CaptureDeps,
  userId: string,
  clientRequestId: string,
): Promise<LedgerTxn | null> {
  // O id tem formato fixo: sem isso um prefixo curto casaria com a captura de outro pedido.
  if (!UUID_PATTERN.test(clientRequestId)) {
    throw new CaptureError('CAPTURE_INVALID_INPUT', 'Identificador da captura deve ser um UUID.')
  }
  const key = captureKey(clientRequestId)
  const page = await deps.ledger.listTransactions(
    { userId },
    { occurrenceKeyPrefix: key, limit: 1 },
  )
  const found = page.items.find((txn) => txn.occurrenceKey === key)
  if (found) return found
  // Absorvido por um previsto (matching): o pedido ficou no `importHash` do sobrevivente.
  const alias = requestAlias(key)
  const absorbed = await deps.ledger.listTransactions({ userId }, { importHash: alias, limit: 1 })
  return absorbed.items.find((txn) => txn.importHash === alias) ?? null
}

async function loadAccount(
  deps: CaptureDeps,
  userId: string,
  accountId: string,
): Promise<CaptureAccount> {
  const account = await deps.accounts.findById(userId, accountId)
  if (!account) throw new CaptureError('CAPTURE_ACCOUNT_NOT_FOUND', 'Conta não encontrada.')
  if (account.isArchived) {
    throw new CaptureError('CAPTURE_ACCOUNT_ARCHIVED', 'Conta arquivada não recebe lançamentos.')
  }
  return account
}

/** Regras que dependem de dados, iguais para pré-visualizar e gravar. */
export async function loadDraftAccounts(
  deps: CaptureDeps,
  userId: string,
  input: CaptureDraftInput,
): Promise<{ account: CaptureAccount; toAccount: CaptureAccount | null }> {
  if (input.isRefund && input.kind !== 'INCOME') {
    throw new CaptureError('CAPTURE_INVALID_INPUT', 'Estorno é sempre uma entrada.')
  }
  const account = await loadAccount(deps, userId, input.accountId)
  const isCard = account.type === 'CREDIT_CARD'

  if (input.installments && (!isCard || input.kind !== 'EXPENSE')) {
    throw new CaptureError(
      'CAPTURE_INSTALLMENTS_REQUIRE_CARD',
      'Parcelamento só vale para despesa em cartão de crédito.',
    )
  }

  if (input.kind === 'TRANSFER') {
    if (!input.toAccountId || input.toAccountId === input.accountId) {
      throw new CaptureError(
        'CAPTURE_INVALID_INPUT',
        'Informe uma conta de destino diferente da origem.',
      )
    }
    const toAccount = await loadAccount(deps, userId, input.toAccountId)
    if (toAccount.type === 'CREDIT_CARD') {
      throw new CaptureError(
        'CAPTURE_TRANSFER_TO_CARD_USE_PAYMENT',
        'Para pagar o cartão, use o pagamento de fatura.',
      )
    }
    if (isCard) {
      throw new LedgerError(
        'LEDGER_CARD_TRANSFER_SOURCE',
        'Cartão de crédito não pode ser origem de transferência.',
      )
    }
    return { account, toAccount }
  }

  if (isCard && input.isRefund) {
    throw new CaptureError(
      'CAPTURE_CARD_REFUND_UNSUPPORTED',
      'Estorno de cartão é feito a partir da compra original, na fatura.',
    )
  }
  if (isCard && input.kind === 'INCOME') {
    throw new CaptureError(
      'CAPTURE_CARD_INCOME_UNSUPPORTED',
      'Cartão de crédito não recebe entradas.',
    )
  }

  if (input.categoryId) {
    const category = await deps.categories.findById(userId, input.categoryId)
    // Categoria arquivada não aparece no contexto da captura: trate como inexistente.
    if (!category || category.isArchived) {
      throw new CaptureError('CAPTURE_CATEGORY_NOT_FOUND', 'Categoria não encontrada.')
    }
    const expected = input.kind === 'EXPENSE' || input.isRefund ? 'EXPENSE' : 'INCOME'
    if (category.type !== expected) {
      throw new CaptureError(
        'CAPTURE_CATEGORY_TYPE_MISMATCH',
        expected === 'EXPENSE'
          ? 'Escolha uma categoria de despesa.'
          : 'Escolha uma categoria de entrada.',
      )
    }
  }
  return { account, toAccount: null }
}

/** Traduz as recusas do módulo de cartões que têm código próprio na captura. */
export function translateCardsError(error: unknown): unknown {
  if (!isCardsError(error)) return error
  if (error.code === 'INSTALLMENT_TOO_SMALL') {
    return new CaptureError('CAPTURE_INSTALLMENT_TOO_SMALL', error.message)
  }
  if (error.code === 'CARD_NOT_CONFIGURED') {
    return new CaptureError('CAPTURE_CARD_NOT_CONFIGURED', error.message)
  }
  return error
}

export async function cycleBoundsOf(deps: CaptureDeps, userId: string): Promise<CycleBounds> {
  return getCycleBounds(todayOf(deps), await deps.cycleSettings.read(userId))
}

/** Fatura de destino e se ela vence dentro do ciclo atual (conta de caixa sempre pesa). */
export async function cashImpact(
  deps: CaptureDeps,
  userId: string,
  account: CaptureAccount,
  statementKey: string | null,
): Promise<Pick<CaptureResult, 'statement' | 'impactsCycleCash'>> {
  const { closingDay, dueDay } = account
  if (!statementKey || closingDay === null || dueDay === null) {
    return { statement: null, impactsCycleCash: account.type !== 'CREDIT_CARD' }
  }
  const cycle = getStatementCycleByKey({ statementKey, closingDay, dueDay })
  const current = getStatementCycle({
    purchaseDate: noonUtc(todayOf(deps)),
    closingDay,
    dueDay,
  })
  const dueDate = isoDay(cycle.dueDate)
  return {
    statement: {
      key: statementKey,
      dueDate,
      closingDate: isoDay(cycle.closingDate),
      isCurrent: statementKey === current.statementKey,
    },
    impactsCycleCash: dueDate <= (await cycleBoundsOf(deps, userId)).end,
  }
}

/** Nunca registra mensagem, `rawText` ou valores: só o nome do erro. */
export function logFailure(step: string, error: unknown): void {
  console.error(`[capture] ${step} falhou:`, error instanceof Error ? error.name : 'unknown')
}
