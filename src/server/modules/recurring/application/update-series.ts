import { fromIsoDate, toIsoDate } from '../domain/dates'
import { RecurringError } from '../domain/errors'
import { signedSeriesAmount, validateSeries } from '../domain/series'
import { assertSeriesRefs, resolveRRule, type SeriesResult } from './create-series'
import type { RecurringDeps, SeriesPatch, SeriesRecord } from './ports'
import { loadSeriesAccounts, rematerializeInUow, resolveToday } from './shared'

export interface UpdateSeriesInput {
  name?: string
  accountId?: string
  toAccountId?: string | null
  categoryId?: string | null
  merchantId?: string | null
  /** Centavos em módulo (> 0). */
  amount?: number
  amountTolerancePct?: number
  dayTolerance?: number
  rrule?: string
  dayOfMonth?: number | 'LAST'
  dtstart?: string
  until?: string | null
  autoConfirm?: boolean
  isActive?: boolean
}

/** Campos cuja mudança exige refazer os previstos futuros. */
const MATERIALIZED_FIELDS = [
  'name',
  'accountId',
  'toAccountId',
  'categoryId',
  'merchantId',
  'amount',
  'rrule',
  'dtstart',
  'until',
  'isActive',
] as const

function toPatch(current: SeriesRecord, input: UpdateSeriesInput): SeriesPatch {
  const dtstart = input.dtstart ?? toIsoDate(current.dtstart)
  const rrule = resolveRRule(input, dtstart)
  const { amount, dayOfMonth, dtstart: newStart, until, ...rest } = input
  void dayOfMonth
  return {
    ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)),
    ...(input.name !== undefined ? { name: input.name.trim() } : {}),
    ...(rrule !== undefined ? { rrule } : {}),
    ...(amount !== undefined ? { amount: signedSeriesAmount(current.kind, amount) } : {}),
    ...(newStart !== undefined ? { dtstart: fromIsoDate(newStart) } : {}),
    ...(until !== undefined ? { until: until === null ? null : fromIsoDate(until) } : {}),
  }
}

/** Edita a série e, na mesma transação, rematerializa os previstos futuros sem match. */
export async function updateSeries(
  userId: string,
  seriesId: string,
  input: UpdateSeriesInput,
  deps: RecurringDeps,
  opts: { today?: string } = {},
): Promise<SeriesResult> {
  const today = resolveToday(deps, opts.today)
  const current = await deps.repo.findSeries(userId, seriesId)
  if (!current) {
    throw new RecurringError('RECURRING_SERIES_NOT_FOUND', 'Série não encontrada.')
  }
  const patch = toPatch(current, input)
  if (Object.keys(patch).length === 0) {
    throw new RecurringError('RECURRING_INVALID_INPUT', 'Nenhum campo informado para atualizar.')
  }
  const next: SeriesRecord = { ...current, ...patch }
  validateSeries({
    ...next,
    dtstart: toIsoDate(next.dtstart),
    until: next.until ? toIsoDate(next.until) : null,
  })
  const accountsChanged = 'accountId' in patch || 'toAccountId' in patch
  if (accountsChanged || 'categoryId' in patch || 'merchantId' in patch || patch.isActive) {
    await assertSeriesRefs(deps, next)
  }
  const accounts = await loadSeriesAccounts(deps, next)
  const rematerialize = MATERIALIZED_FIELDS.some((field) => field in patch)

  return deps.ledger.runInTransaction({ userId }, async (uow) => {
    const locked = await deps.repo.lockSeries(userId, seriesId, uow.tx)
    if (!locked) throw new RecurringError('RECURRING_SERIES_NOT_FOUND', 'Série não encontrada.')
    const updated = await deps.repo.updateSeries(userId, seriesId, patch, uow.tx)
    const materialized = rematerialize
      ? await rematerializeInUow(deps, uow, updated, accounts, today)
      : { created: 0, updated: 0, removed: 0 }
    const stored = (await deps.repo.lockSeries(userId, seriesId, uow.tx))!
    return { series: stored, materialized }
  })
}
