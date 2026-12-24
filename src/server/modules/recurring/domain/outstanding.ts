/**
 * `OUTSTANDING` é estado derivado (RN-08): `PLANNED` com `date < today - tolerância`. Nada é
 * gravado; o item continua contando no caixa.
 */
import { diffDays } from './dates'

/** Tolerância de dias para previstos sem série (renda, DAS, avulsos). */
export const DEFAULT_DAY_TOLERANCE = 3

/** Dias corridos desde o vencimento (negativo ou zero se ainda não venceu). */
export function daysOverdue(date: string, today: string): number {
  return diffDays(date, today)
}

export function isOutstanding(
  date: string,
  today: string,
  dayTolerance: number = DEFAULT_DAY_TOLERANCE,
): boolean {
  return daysOverdue(date, today) > dayTolerance
}

/** Só os atrasados, com `daysOverdue`, do mais antigo para o mais recente. */
export function selectOutstanding<
  T extends { id: string; date: string; dayTolerance?: number | null },
>(planned: readonly T[], today: string): Array<T & { daysOverdue: number }> {
  return planned
    .filter((item) => isOutstanding(item.date, today, item.dayTolerance ?? DEFAULT_DAY_TOLERANCE))
    .map((item) => ({ ...item, daysOverdue: daysOverdue(item.date, today) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
}
