import { asPeriodRoutine, type LedgerTxn, type LedgerUnitOfWork } from '@/server/modules/ledger'
import { fromIsoDate, todayInZone } from '../domain/dates'
import { occurrencePrefix } from '../domain/materialize'
import type { RecurringDeps, SeriesRecord } from './ports'
import { listAll, loadSeriesAccounts, lockPlanned } from './shared'

/** Campos do previsto levados para o lançamento confirmado. */
function carried(txn: LedgerTxn) {
  return {
    date: txn.date,
    description: txn.description,
    notes: txn.notes,
    tags: txn.tags,
    source: txn.source,
    status: 'CLEARED' as const,
    review: 'NEEDS_REVIEW' as const,
  }
}

function links(txn: LedgerTxn) {
  return {
    seriesId: txn.seriesId,
    occurrenceKey: txn.occurrenceKey,
    statementId: txn.statementId,
    statementKey: txn.statementKey,
    categorySource: txn.categorySource,
    aiConfidence: txn.aiConfidence,
  }
}

/**
 * O ledger não altera `review` numa edição, então o previsto é apagado e recriado como `CLEARED`
 * + `NEEDS_REVIEW`, com a mesma `occurrenceKey`, na mesma transação.
 */
async function confirmForReview(uow: LedgerUnitOfWork, txn: LedgerTxn): Promise<void> {
  if (txn.transferId === null) {
    await uow.deleteTransaction(txn.id)
    await uow.createTransaction({
      ...carried(txn),
      ...links(txn),
      accountId: txn.accountId,
      kind: txn.kind,
      amount: txn.kind === 'ADJUSTMENT' ? txn.amount : Math.abs(txn.amount),
      categoryId: txn.categoryId,
      merchantId: txn.merchantId,
      excludeFromBudget: txn.excludeFromBudget,
    })
    return
  }
  const legs = await uow.findTransferLegs(txn.transferId)
  const incoming = legs.find((l) => l.id !== txn.id)!
  await uow.deleteTransaction(txn.id)
  await uow.createTransfer({
    ...carried(txn),
    kind: txn.kind === 'CARD_PAYMENT' ? 'CARD_PAYMENT' : 'TRANSFER',
    sourceAccountId: txn.accountId,
    destinationAccountId: incoming.accountId,
    amount: Math.abs(txn.amount),
    outgoing: links(txn),
    incoming: links(incoming),
  })
}

/**
 * `autoConfirm`: previstos com data <= hoje viram `CLEARED` com `NEEDS_REVIEW`. Nunca
 * retroativo: datas anteriores à criação da série ficam `PLANNED` (não mexem no saldo sozinhas).
 */
export async function autoConfirmSeries(
  series: SeriesRecord,
  deps: RecurringDeps,
  today: string,
): Promise<number> {
  // Conta arquivada não aceita lançamentos: tentar confirmar faria o cron falhar todo dia.
  if (!series.autoConfirm || (await loadSeriesAccounts(deps, series)).archived) return 0
  const floor = fromIsoDate(todayInZone(series.createdAt))
  const { userId, id } = series
  // Rotina: não é recusada em período conferido, só informada (FC2-EX-19).
  const confirm = () =>
    deps.ledger.runInTransaction({ userId }, async (uow) => {
      const locked = await deps.repo.lockSeries(userId, id, uow.tx)
      if (!locked || !locked.isActive || !locked.autoConfirm) return 0
      const filter = {
        occurrenceKeyPrefix: occurrencePrefix(id),
        status: 'PLANNED' as const,
        from: floor,
        to: fromIsoDate(today),
      }
      const due = await listAll((input) => uow.listTransactions(input), filter)
      if (due.length === 0) return 0
      await lockPlanned(uow, due)
      const stillDue = await listAll((input) => uow.listTransactions(input), filter)
      for (const txn of stillDue) await confirmForReview(uow, txn)
      return stillDue.length
    })
  return asPeriodRoutine(confirm)
}
