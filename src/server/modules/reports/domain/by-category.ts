/** Consumo por categoria raiz: 9 maiores, "Outros" e "Sem categoria", contra o período anterior. */
import { abatementEntries, consumptionOf, deltaPct, isWithin, shareOf } from './shared'
import type { ReportTxn } from './types'

export const TOP_CATEGORIES = 9
const UNCATEGORIZED = 'sem-categoria'

export interface CategoryLine {
  key: string
  name: string
  icon: string | null
  colorKey: string | null
  total: number
  previous: number
  deltaPct: number | null
  share: number
}

export interface CategoryBreakdown {
  total: number
  previousTotal: number
  deltaPct: number | null
  lines: CategoryLine[]
}

type Sum = {
  key: string
  name: string
  icon: string | null
  colorKey: string | null
  total: number
  previous: number
}

export function buildCategoryBreakdown(
  txns: readonly ReportTxn[],
  period: { from: string; to: string },
  previousPeriod: { from: string; to: string },
): CategoryBreakdown {
  const sums = new Map<string, Sum>()
  let total = 0
  let previousTotal = 0
  for (const txn of txns.flatMap(abatementEntries)) {
    const spent = consumptionOf(txn)
    if (spent === 0) continue
    const current = isWithin(txn.date, period)
    if (!current && !isWithin(txn.date, previousPeriod)) continue
    const root = txn.rootCategory ?? txn.category
    const key = root?.key ?? UNCATEGORIZED
    const sum = sums.get(key) ?? {
      key,
      name: root?.name ?? 'Sem categoria',
      icon: root?.icon ?? null,
      colorKey: root?.colorKey ?? null,
      total: 0,
      previous: 0,
    }
    if (current) {
      sum.total += spent
      total += spent
    } else {
      sum.previous += spent
      previousTotal += spent
    }
    sums.set(key, sum)
  }

  const spentNow = [...sums.values()].filter((sum) => sum.total !== 0)
  const ranked = spentNow.filter((s) => s.key !== UNCATEGORIZED).sort((a, b) => b.total - a.total)
  const rest = ranked.slice(TOP_CATEGORIES)
  const groups = ranked.slice(0, TOP_CATEGORIES)
  if (rest.length > 0) {
    groups.push({
      key: 'outros-agrupados',
      name: 'Outros',
      icon: null,
      colorKey: null,
      total: rest.reduce((sum, item) => sum + item.total, 0),
      previous: rest.reduce((sum, item) => sum + item.previous, 0),
    })
  }
  const uncategorized = spentNow.find((sum) => sum.key === UNCATEGORIZED)
  if (uncategorized) groups.push(uncategorized)

  const values = groups.map((group) => group.total)
  return {
    total,
    previousTotal,
    deltaPct: deltaPct(total, previousTotal),
    lines: groups.map((group) => ({
      ...group,
      deltaPct: deltaPct(group.total, group.previous),
      share: shareOf(group.total, values),
    })),
  }
}
