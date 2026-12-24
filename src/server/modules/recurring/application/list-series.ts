import { addDays, maxIso, toIsoDate } from '../domain/dates'
import { seriesOccurrences } from '../domain/materialize'
import type { RecurringDeps, SeriesRecord } from './ports'
import { resolveToday, scheduleOf } from './shared'

export interface SeriesView extends Omit<
  SeriesRecord,
  'dtstart' | 'until' | 'materializedUntil' | 'userId'
> {
  dtstart: string
  until: string | null
  materializedUntil: string | null
  /** Próxima data da regra a partir de hoje (até 2 anos), ou `null` (inativa/encerrada). */
  nextDate: string | null
}

export function toSeriesView(series: SeriesRecord, today: string): SeriesView {
  const { userId, dtstart, until, materializedUntil, ...rest } = series
  void userId
  void until
  const schedule = scheduleOf(series)
  const next = series.isActive
    ? seriesOccurrences(schedule, maxIso(schedule.dtstart, today), addDays(today, 731))[0]
    : undefined
  return {
    ...rest,
    dtstart: toIsoDate(dtstart),
    until: schedule.until ?? null,
    materializedUntil: materializedUntil ? toIsoDate(materializedUntil) : null,
    nextDate: next ?? null,
  }
}

export async function listSeries(
  userId: string,
  opts: { today?: string; activeOnly?: boolean },
  deps: Pick<RecurringDeps, 'repo' | 'clock'>,
): Promise<SeriesView[]> {
  const today = resolveToday(deps, opts.today)
  const series = await deps.repo.listSeries(userId, { activeOnly: opts.activeOnly })
  return series.map((s) => toSeriesView(s, today))
}
