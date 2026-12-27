/** Consumo por natureza (obrigatório, necessário, desejo) da categoria; a filha herda da raiz. */
import { abatementEntries, consumptionOf, isWithin, shareOf } from './shared'
import type { ReportNature, ReportTxn } from './types'

export type NatureKey = ReportNature | 'NONE'

export const NATURE_ORDER: readonly NatureKey[] = ['MUST', 'NEED', 'WANT', 'NONE']

export const NATURE_NAMES: Record<NatureKey, string> = {
  MUST: 'Obrigatório',
  NEED: 'Necessário',
  WANT: 'Desejo',
  NONE: 'Sem natureza',
}

export interface NatureSplit {
  total: number
  parts: Array<{ key: NatureKey; name: string; total: number; count: number; share: number }>
}

export function buildNatureSplit(
  txns: readonly ReportTxn[],
  period: { from: string; to: string },
): NatureSplit {
  const sums = new Map(NATURE_ORDER.map((key) => [key, { total: 0, count: 0 }]))
  const counted = new Set<string>()
  for (const txn of txns.flatMap(abatementEntries)) {
    const spent = consumptionOf(txn)
    if (spent === 0 || !isWithin(txn.date, period)) continue
    const nature = txn.category?.nature ?? txn.rootCategory?.nature ?? 'NONE'
    const entry = sums.get(nature)!
    entry.total += spent
    if (!counted.has(`${nature}|${txn.id}`)) entry.count += 1
    counted.add(`${nature}|${txn.id}`)
  }
  const values = [...sums.values()].map((entry) => entry.total)
  return {
    total: values.reduce((sum, value) => sum + value, 0),
    parts: NATURE_ORDER.map((key) => {
      const entry = sums.get(key)!
      return { key, name: NATURE_NAMES[key], ...entry, share: shareOf(entry.total, values) }
    }),
  }
}
