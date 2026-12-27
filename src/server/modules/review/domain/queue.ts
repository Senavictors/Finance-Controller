/** Fila do Inbox (FC2-F4-05): motivos, sugestões e ordenação. Puro. Centavos inteiros. */
import type { LedgerTxn } from '@/server/modules/ledger'

export const REVIEW_REASONS = [
  'SEM_CATEGORIA',
  'MATCH_AMBIGUO',
  'POSSIVEL_TRANSFERENCIA',
  'POSSIVEL_DUPLICADO',
  'A_CONFIRMAR',
] as const
export type ReviewReason = (typeof REVIEW_REASONS)[number]

export type SuggestionSource = 'RULE_USER' | 'RULE_LEARNED' | 'MERCHANT_DEFAULT' | 'MERCHANT_RECENT'

export interface ReviewSuggestion {
  categoryId: string
  categoryName: string
  source: SuggestionSource
  explanation: string
}

export interface ReviewItem {
  id: string
  /** AAAA-MM-DD. */
  date: string
  /** Centavos, assinado. */
  amount: number
  description: string
  rawDescription: string | null
  accountId: string
  accountName: string
  kind: string
  /** `estorno` ou `reembolso` (FC2-EX-22). */
  role?: 'estorno' | 'reembolso' | null
  categoryId: string | null
  categoryName: string | null
  reasons: ReviewReason[]
  /** No máximo 2; a primeira é a padrão. */
  suggestions: ReviewSuggestion[]
  plannedMatches: Array<{ id: string; description: string; date: string; amount: number }>
  /** Ids de lançamentos que podem ser o mesmo gasto. */
  duplicateIds: string[]
}

const CATEGORIZED_KINDS: ReadonlySet<string> = new Set(['EXPENSE', 'INCOME', 'FEE', 'INTEREST'])
export const needsCategory = (txn: Pick<LedgerTxn, 'kind' | 'categoryId'>) =>
  CATEGORIZED_KINDS.has(txn.kind) && txn.categoryId === null

/** Categorias de receita para entradas, de despesa para o resto. */
export const categoryTypeFor = (kind: string) => (kind === 'INCOME' ? 'INCOME' : 'EXPENSE')

/** Ajuste criado pela conferência de saldo: não é gasto nem renda, não há o que revisar. */
export const isBalanceAdjustment = (txn: { kind: string; occurrenceKey: string | null }) =>
  txn.kind === 'ADJUSTMENT' && (txn.occurrenceKey?.startsWith('reconciliation:') ?? false)

export const DUPLICATE_DAY_WINDOW = 1
const DAY_MS = 86_400_000

/** Mesma conta, mesmo valor, até um dia de diferença e mesmo estabelecimento. */
export function findDuplicates(
  txn: LedgerTxn,
  all: readonly LedgerTxn[],
  keyOf: (txn: LedgerTxn) => string,
): string[] {
  const key = keyOf(txn)
  return all
    .filter(
      (other) =>
        other.id !== txn.id &&
        other.status !== 'PLANNED' &&
        other.accountId === txn.accountId &&
        other.amount === txn.amount &&
        Math.abs(other.date.getTime() - txn.date.getTime()) <= DUPLICATE_DAY_WINDOW * DAY_MS &&
        keyOf(other) === key,
    )
    .map((other) => other.id)
}

/** Match pendente primeiro; depois data e valor absoluto, decrescentes. */
export function sortQueue(items: readonly ReviewItem[]): ReviewItem[] {
  const pending = (item: ReviewItem) =>
    item.reasons.includes('MATCH_AMBIGUO') || item.reasons.includes('POSSIVEL_TRANSFERENCIA')
  return [...items].sort(
    (a, b) =>
      Number(pending(b)) - Number(pending(a)) ||
      b.date.localeCompare(a.date) ||
      Math.abs(b.amount) - Math.abs(a.amount) ||
      a.id.localeCompare(b.id),
  )
}

/** Sem repetir categoria, no máximo duas, na ordem recebida. */
export function pickSuggestions(candidates: readonly ReviewSuggestion[]): ReviewSuggestion[] {
  const seen = new Set<string>()
  return candidates
    .filter((c) => !seen.has(c.categoryId) && Boolean(seen.add(c.categoryId)))
    .slice(0, 2)
}
