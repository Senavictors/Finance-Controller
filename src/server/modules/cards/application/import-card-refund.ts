import type {
  CreateTransactionInput,
  CreateTransactionResult,
  LedgerUnitOfWork,
} from '@/server/modules/ledger'
import { isCardPaymentCredit } from '@/server/modules/reports/domain/shared'
import { addMonthsToKey } from '../domain/calendar'
import { isCardConfigured } from '../domain/statement-cycle'
import type { CardsContext, CardsDeps, StatementRow } from './ports'
import {
  cycleFor,
  cycleForKey,
  draftStatement,
  ensureAndLockStatements,
  isPaidOut,
  listAllTransactions,
  liveTotals,
  lockExistingStatements,
  refreshStatement,
  todayOf,
  type ConfiguredCard,
} from './shared'

/**
 * Grava um estorno importado (FC2-EX-16): no cartão ele nasce já vinculado à fatura do ciclo da
 * própria data ou, se essa estiver paga, à primeira não paga a partir da atual, na mesma
 * transação do ledger. O vínculo é definitivo: o sync só vincula lançamento sem fatura, e o
 * recálculo não tira nem põe em fatura com pagamento. Valor, data e categoria não mudam.
 *
 * Fora do cartão (ou cartão sem ciclo configurado, ou pagamento gravado como crédito) é um
 * lançamento comum.
 */
export function createImportedRefund(
  deps: CardsDeps,
  ctx: CardsContext,
  input: CreateTransactionInput,
): Promise<CreateTransactionResult> {
  return deps.ledger.runInTransaction(ctx, async (uow) => {
    const account = await deps.repo.findAccount(ctx.userId, input.accountId, uow.tx)
    if (
      !account ||
      account.type !== 'CREDIT_CARD' ||
      !isCardConfigured(account) ||
      isCardPaymentCredit({
        kind: input.kind,
        amount: input.amount,
        description: input.description,
        account,
      })
    ) {
      return uow.createTransaction(input)
    }

    const statement = await refundStatement(deps, uow, ctx, account as ConfiguredCard, input.date)
    const created = await uow.createTransaction({
      ...input,
      statementId: statement.id,
      statementKey: statement.statementKey,
    })
    await refreshStatement(deps, uow, ctx, statement)
    return created
  })
}

/** Fatura que recebe o crédito, criada se faltar e travada antes da escrita no ledger. */
async function refundStatement(
  deps: CardsDeps,
  uow: LedgerUnitOfWork,
  ctx: CardsContext,
  card: ConfiguredCard,
  date: Date,
): Promise<StatementRow> {
  const lock = async (key: string) => {
    const draft = draftStatement(ctx, card, cycleForKey(card, key), deps.uuid())
    return (await ensureAndLockStatements(deps, uow, ctx, [draft])).get(key)!
  }
  const paidOut = async (row: StatementRow) => {
    const items = await listAllTransactions(uow, { statementId: row.id })
    return isPaidOut(liveTotals(deps, row, items).totals)
  }

  const existing = await deps.repo.listStatements(ctx.userId, card.id, uow.tx)
  await lockExistingStatements(
    deps,
    uow,
    ctx,
    existing.map((row) => row.id),
  )

  let statement = await lock(cycleFor(card, date).statementKey)
  if (!(await paidOut(statement))) return statement

  let key = cycleFor(card, todayOf(deps)).statementKey
  statement = await lock(key)
  while (await paidOut(statement)) {
    key = addMonthsToKey(key, 1)
    statement = await lock(key)
  }
  return statement
}
