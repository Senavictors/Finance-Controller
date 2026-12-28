/** Aritmética de "dia do mês" que atravessa a virada (30/31 e 1/2 são vizinhos). Puro. */
import { diffDays } from './dates'

export const monthOf = (iso: string): string => iso.slice(0, 7)

const monthIndex = (month: string): number =>
  Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1

export function addMonthsToMonth(month: string, months: number): string {
  const index = monthIndex(month) + months
  const year = Math.floor(index / 12)
  return `${year}-${String(index - year * 12 + 1).padStart(2, '0')}`
}

/** Dia `day` do mês, limitado ao último dia (31 em fevereiro vira 28 ou 29). */
export function dayInMonth(month: string, day: number): string {
  const [year, mm] = month.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(year, mm, 0)).getUTCDate()
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`
}

export const lastDayOfMonth = (month: string): string => dayInMonth(month, 31)

/**
 * Mês a que uma cobrança pertence, dado o dia habitual: o da âncora mais próxima. Dia habitual
 * 31 e cobrança em 01/03 pertence a fevereiro.
 */
export function competence(date: string, day: number): { month: string; offset: number } {
  const month = monthOf(date)
  return [-1, 0, 1]
    .map((shift) => {
      const candidate = addMonthsToMonth(month, shift)
      return { month: candidate, offset: diffDays(dayInMonth(candidate, day), date) }
    })
    .sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset) || a.month.localeCompare(b.month))[0]!
}

/** Distância entre dois dias do mês, circular. */
export function dayOfMonthDistance(a: number, b: number): number {
  const direct = Math.abs(a - b)
  return Math.min(direct, Math.abs(31 - direct))
}

/** Mediana inteira (média arredondada dos dois centrais). Lista vazia: 0. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return 0
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2)
}

/** `true` se `value` difere de `reference` em no máximo `pct` por cento (módulos). */
export function withinPct(value: number, reference: number, pct: number): boolean {
  return Math.abs(Math.abs(value) - Math.abs(reference)) * 100 <= Math.abs(reference) * pct
}
