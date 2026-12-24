import type { LedgerTxn } from '@/server/modules/ledger'
import { fromIsoDate, minIso, toIsoDate } from '../domain/dates'
import { RecurringError } from '../domain/errors'
import type { RecurringDeps } from './ports'
import { lockPlanned, requireTxn, resolveToday } from './shared'

export interface ConfirmPlannedInput {
  transactionId: string
  /** Centavos em módulo (> 0); omitido = o previsto. */
  amount?: number
  /** `YYYY-MM-DD`; omitida = a data prevista, limitada a hoje. */
  date?: string
}

/**
 * Confirmação manual de um previsto ("confirmar pagamento/recebimento"): vira `CLEARED`.
 * Previstos de renda MEI devem ser confirmados pelo módulo `income` (recalcula o `MeiLedger`).
 */
export async function confirmPlanned(
  userId: string,
  input: ConfirmPlannedInput,
  deps: RecurringDeps,
  opts: { today?: string } = {},
): Promise<{ transaction: LedgerTxn }> {
  const today = resolveToday(deps, opts.today)
  if (input.amount !== undefined && (!Number.isInteger(input.amount) || input.amount <= 0)) {
    throw new RecurringError('RECURRING_INVALID_INPUT', 'O valor deve ser um inteiro positivo.', {
      field: 'amount',
    })
  }
  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    await lockPlanned(uow, [await requireTxn(uow, input.transactionId)])
    const current = await requireTxn(uow, input.transactionId)
    if (current.occurrenceKey?.startsWith('income:')) {
      throw new RecurringError(
        'RECURRING_USE_INCOME_CONFIRM',
        'Confirme esta renda pela tela de renda.',
      )
    }
    if (current.status !== 'PLANNED') {
      throw new RecurringError('RECURRING_NOT_PLANNED', 'Este previsto já foi confirmado.')
    }
    const date = input.date ?? minIso(toIsoDate(current.date), today)
    const updated = await uow.updateTransaction(current.id, {
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      date: fromIsoDate(date),
      status: 'CLEARED',
    })
    return { transaction: updated.transaction }
  })
}
