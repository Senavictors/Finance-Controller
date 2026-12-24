/** Decide se um lançamento de um lote pode ser apagado ao desfazer. Domínio puro. */
export type KeepReason =
  | 'ABSORBED'
  | 'RECONCILED'
  | 'EDITED'
  | 'PAIRED'
  | 'SERIES'
  | 'HAS_DEPENDENTS'

/** Folga entre o relógio que carimba o lote e o que carimba o lançamento. */
const CLOCK_SLACK_MS = 5_000

export interface UndoCandidate {
  id: string
  status: string
  source: string
  createdAt: Date
  userLocked: Record<string, boolean>
  transferId: string | null
  seriesId: string | null
  occurrenceKey: string | null
  hasDependents: boolean
}

/**
 * `null` = pode apagar. Um previsto que absorveu a linha importada herda o lote, mas mantém a
 * própria origem e a data de criação: por isso origem diferente de `IMPORT` ou criação anterior
 * ao lote também contam como absorção, mesmo sem registro no `merge_log`.
 */
export function keepReason(
  txn: UndoCandidate,
  batchCreatedAt: Date,
  absorbed: ReadonlySet<string>,
): KeepReason | null {
  if (txn.status === 'RECONCILED') return 'RECONCILED'
  if (
    absorbed.has(txn.id) ||
    txn.source !== 'IMPORT' ||
    txn.createdAt.getTime() < batchCreatedAt.getTime() - CLOCK_SLACK_MS
  ) {
    return 'ABSORBED'
  }
  if (Object.values(txn.userLocked).some(Boolean)) return 'EDITED'
  if (txn.transferId !== null) return 'PAIRED'
  if (txn.seriesId !== null || txn.occurrenceKey !== null) return 'SERIES'
  if (txn.hasDependents) return 'HAS_DEPENDENTS'
  return null
}
