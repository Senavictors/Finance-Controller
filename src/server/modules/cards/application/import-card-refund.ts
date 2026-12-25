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
  hasCharges,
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
 * própria data, na mesma transação do ledger. Vai para a primeira não paga a partir da atual se
 * essa estiver paga, se o ciclo já fechou sem nenhuma cobrança ou se a data for futura. O sync só
 * vincula lançamento sem fatura, e o recálculo respeita a mesma regra. Valor, data e categoria
 * não mudam. `cardNotConfigured`: cartão sem ciclo, o estorno ficou sem fatura.
 *
 * Fora do cartão (ou cartão sem ciclo configurado, ou pagamento gravado como crédito) é um
 * lançamento comum.
 */
export function createImportedRefund(
  deps: CardsDeps,
  ctx: CardsContext,
  input: CreateTransactionInput,
): Promise<CreateTransactionResult & { cardNotConfigured?: boolean }> {
  return deps.ledger.runInTransaction(ctx, async (uow) => {
    const account = await deps.repo.findAccount(ctx.userId, input.accountId, uow.tx)
    if (
      !account ||
      account.type !== 'CREDIT_CARD' ||
      isCardPaymentCredit({
        kind: input.kind,
        amount: input.amount,
        description: input.description,
        account,
      })
    ) {
      return uow.createTransaction(input)
    }
    if (!isCardConfigured(account)) {
      return { ...(await uow.createTransaction(input)), cardNotConfigured: true }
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

  const today = todayOf(deps)
  const current = cycleFor(card, today).statementKey
  const own = cycleFor(card, date)
  if (date <= today && own.statementKey !== current) {
    const row = existing.find((item) => item.statementKey === own.statementKey)
    const closed = (row ?? own).closingDate < today
    const items = closed ? await listAllTransactions(uow, { accountId: card.id }) : []
    if (!closed || hasCharges(card, items, own.statementKey, row?.id)) {
      const statement = await lock(own.statementKey)
      if (!(await paidOut(statement))) return statement
    }
  }

  let key = current
  let statement = await lock(key)
  while (await paidOut(statement)) {
    key = addMonthsToKey(key, 1)
    statement = await lock(key)
  }
  return statement
}
