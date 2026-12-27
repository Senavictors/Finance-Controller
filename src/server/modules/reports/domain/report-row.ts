/** Linha do ledger (com a categoria e, no estorno, a compra) para o `ReportTxn`. Domínio puro. */
import { REFUND_TAG } from './shared'
import type { ReportCategoryRef, ReportTxn } from './types'

type CategoryRow = ReportCategoryRef & { parent: ReportCategoryRef | null }

export type ReportRow = Omit<ReportTxn, 'category' | 'rootCategory'> & {
  category: CategoryRow | null
  /** Compra que o estorno desfaz (`refundOfId`). */
  refundOf?: { excludeFromBudget: boolean; category: CategoryRow | null } | null
}

const refOf = ({ id, key, name, icon, colorKey, nature }: ReportCategoryRef) => ({
  id,
  key,
  name,
  icon,
  colorKey,
  nature,
})

/**
 * O estorno importado e vinculado (FC2-EX-20) não tem categoria própria: acompanha a da compra,
 * mesmo categorizada depois, e a exclusão dela.
 */
export function toReportTxn({ refundOf, category: own, ...row }: ReportRow): ReportTxn {
  const inherits = row.kind === 'ADJUSTMENT' && row.tags.includes(REFUND_TAG) ? refundOf : null
  const chosen = own ?? inherits?.category ?? null
  const category = chosen ? refOf(chosen) : null
  return {
    ...row,
    excludeFromBudget: row.excludeFromBudget || inherits?.excludeFromBudget === true,
    category,
    rootCategory: chosen?.parent ?? category,
  }
}
