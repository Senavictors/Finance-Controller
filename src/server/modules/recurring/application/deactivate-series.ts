import { RecurringError } from '../domain/errors'
import { occurrenceDateOf, occurrencePrefix } from '../domain/materialize'
import type { RecurringDeps, SeriesRecord } from './ports'
import { listAll, resolveToday } from './shared'

/**
 * Desativa a série (RN-10): apaga os `PLANNED` futuros (ocorrência >= hoje) sem match e mantém o
 * histórico, inclusive os atrasados (são dívidas em aberto; o usuário decide). Idempotente.
 */
export async function deactivateSeries(
  userId: string,
  seriesId: string,
  deps: RecurringDeps,
  opts: { today?: string } = {},
): Promise<{ series: SeriesRecord; removed: number }> {
  const today = resolveToday(deps, opts.today)
  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    const locked = await deps.repo.lockSeries(userId, seriesId, uow.tx)
    if (!locked) throw new RecurringError('RECURRING_SERIES_NOT_FOUND', 'Série não encontrada.')

    const planned = await listAll((input) => uow.listTransactions(input), {
      occurrenceKeyPrefix: occurrencePrefix(seriesId),
      status: 'PLANNED',
    })
    const future = planned.filter((t) => occurrenceDateOf(seriesId, t.occurrenceKey)! >= today)
    await uow.lockOccurrenceKeys(future.map((t) => t.occurrenceKey!))
    for (const txn of future) await uow.deleteTransaction(txn.id)

    const series = await deps.repo.updateSeries(
      userId,
      seriesId,
      { isActive: false, materializedUntil: null },
      uow.tx,
    )
    return { series, removed: future.length }
  })
}
