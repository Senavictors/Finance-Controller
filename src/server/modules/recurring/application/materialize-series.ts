import { RecurringError } from '../domain/errors'
import type { RecurringDeps } from './ports'
import { loadSeriesAccounts, materializeInUow, resolveToday, type SyncResult } from './shared'

/**
 * Materializa uma série até hoje + 90 dias. Idempotente. Também é o gancho da materialização
 * "preguiçosa" na abertura do app (ADR-030).
 */
export async function materializeSeries(
  userId: string,
  seriesId: string,
  deps: RecurringDeps,
  opts: { today?: string } = {},
): Promise<SyncResult> {
  const today = resolveToday(deps, opts.today)
  const series = await deps.repo.findSeries(userId, seriesId)
  if (!series) throw new RecurringError('RECURRING_SERIES_NOT_FOUND', 'Série não encontrada.')
  const accounts = await loadSeriesAccounts(deps, series)

  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    const locked = await deps.repo.lockSeries(userId, seriesId, uow.tx)
    if (!locked) throw new RecurringError('RECURRING_SERIES_NOT_FOUND', 'Série não encontrada.')
    return materializeInUow(deps, uow, locked, accounts, today)
  })
}
