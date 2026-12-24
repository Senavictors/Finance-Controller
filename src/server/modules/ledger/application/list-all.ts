import type { LedgerTxn } from '../domain/types'
import type { LedgerReader, TxnListFilter } from './ports'

/** Todas as páginas de `listTransactions`. */
export async function listAllTransactions(
  reader: LedgerReader,
  userId: string,
  filter: Omit<TxnListFilter, 'limit' | 'cursor'>,
): Promise<LedgerTxn[]> {
  const items: LedgerTxn[] = []
  let cursor: string | undefined
  do {
    const page = await reader.listTransactions(userId, {
      ...filter,
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return items
}
