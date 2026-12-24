/**
 * Quais ocorrências de uma série materializar como `PLANNED` (ADR-020). Puro: `today` é
 * parâmetro; a idempotência no banco é a `occurrenceKey` (`<seriesId>:<AAAA-MM-DD>`).
 */
import { addDays, maxIso, minIso } from './dates'
import { clampShortMonths, expandRRule } from './rrule'

export const MATERIALIZATION_HORIZON_DAYS = 90

export interface SeriesSchedule {
  rrule: string
  dtstart: string
  until?: string | null
}

export function seriesOccurrences(series: SeriesSchedule, from: string, to: string): string[] {
  if (from > to) return []
  return expandRRule(
    {
      rrule: clampShortMonths(series.rrule, series.dtstart),
      dtstart: series.dtstart,
      until: series.until,
    },
    from,
    to,
  )
}

export interface MaterializationPlan {
  dates: string[]
  from: string
  to: string
  /** Novo `materializedUntil` (nunca anda para trás). */
  materializedUntil: string | null
}

export function planMaterialization(
  series: SeriesSchedule & { materializedUntil?: string | null; isActive: boolean },
  opts: { today: string; horizonDays?: number },
): MaterializationPlan {
  const previous = series.materializedUntil ?? null
  const from = previous ? maxIso(series.dtstart, addDays(previous, 1)) : series.dtstart
  const horizon = addDays(opts.today, opts.horizonDays ?? MATERIALIZATION_HORIZON_DAYS)
  const to = series.until ? minIso(horizon, series.until) : horizon
  if (!series.isActive || from > to) {
    return { dates: [], from, to, materializedUntil: previous }
  }
  return { dates: seriesOccurrences(series, from, to), from, to, materializedUntil: to }
}

export function occurrencePrefix(seriesId: string): string {
  return `${seriesId}:`
}

export function occurrenceKeyFor(seriesId: string, date: string): string {
  return `${seriesId}:${date}`
}

/** Data da ocorrência gravada na chave, ou `null` se a chave não for desta série. */
export function occurrenceDateOf(seriesId: string, key: string | null): string | null {
  const prefix = occurrencePrefix(seriesId)
  return key?.startsWith(prefix) ? key.slice(prefix.length) : null
}
