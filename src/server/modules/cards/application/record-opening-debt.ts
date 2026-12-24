import type { LedgerUnitOfWork } from '@/server/modules/ledger'
import type { CardsContext, CardsDeps } from './ports'
import {
  cycleFor,
  draftStatement,
  ensureAndLockStatements,
  loadCard,
  refreshStatement,
  todayOf,
} from './shared'

/** Nome da linha na fatura. A identificação é pela tag reservada, nunca pelo texto. */
export const OPENING_DEBT_DESCRIPTION = 'Saldo anterior'

export interface RecordOpeningDebtInput {
  accountId: string
  /** Dívida assinada em centavos (< 0). */
  amount: number
  /** Dia informado para o saldo inicial (meio-dia UTC). */
  date: Date
}

/**
 * Lança a dívida que o cartão já tinha na fatura ABERTA (a do ciclo de hoje), na unit of work
 * de quem cria a conta (FC2-EX-12). Data futura ou de outro ciclo vira hoje: o recálculo de
 * faturas move o ajuste pela data e o tiraria da fatura aberta.
 */
export async function recordOpeningDebt(
  deps: CardsDeps,
  ctx: CardsContext,
  uow: LedgerUnitOfWork,
  input: RecordOpeningDebtInput,
): Promise<void> {
  const card = await loadCard(deps, ctx, input.accountId, uow.tx)
  const today = todayOf(deps)
  const cycle = cycleFor(card, today)
  const sameCycle =
    input.date <= today && cycleFor(card, input.date).statementKey === cycle.statementKey

  const locked = await ensureAndLockStatements(deps, uow, ctx, [
    draftStatement(ctx, card, cycle, deps.uuid()),
  ])
  const statement = locked.get(cycle.statementKey)!

  await uow.createTransaction({
    accountId: card.id,
    kind: 'ADJUSTMENT',
    amount: input.amount,
    date: sameCycle ? input.date : today,
    description: OPENING_DEBT_DESCRIPTION,
    status: 'CLEARED',
    source: 'MANUAL',
    review: 'REVIEWED',
    excludeFromBudget: true,
    openingDebt: true,
    statementId: statement.id,
    statementKey: statement.statementKey,
  })
  await refreshStatement(deps, uow, ctx, statement)
}
