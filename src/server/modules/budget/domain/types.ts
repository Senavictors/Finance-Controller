import type { CycleWindow } from './cycle'

export const BUDGET_BUCKETS = ['FIXED', 'NON_MONTHLY', 'FLEX'] as const
export type BudgetBucket = (typeof BUDGET_BUCKETS)[number]

/** Teto de valores do orçamento (cabe em `Int` do banco). */
export const MAX_BUDGET_CENTS = 2_000_000_000

export type FlexStatus = 'OK' | 'WARN' | 'OVER'

export type FlexInputTx = {
  id: string
  /** Data da compra (`YYYY-MM-DD`), nunca a do vencimento da fatura. */
  date: string
  /** Positivo = gasto; estornos vêm negativos. */
  amountCents: number
  categoryId: string | null
  excludeFromBudget: boolean
  kind: 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'CARD_PAYMENT' | 'FEE' | 'INTEREST' | 'ADJUSTMENT'
  /** Só `PLANNED` muda o resultado (não é gasto). Ausente = já realizado. */
  status?: 'PLANNED' | 'PENDING' | 'CLEARED' | 'RECONCILED'
}

export type FlexWatchlist = {
  categoryId: string
  limitCents: number
  /** Categorias somadas no limite (a própria e as filhas). Ausente = só `categoryId`. */
  memberCategoryIds?: string[]
}

export type FlexInput = {
  today: string
  cycle: CycleWindow
  flexCents: number
  /** Categorias do balde FLEX (as demais são FIXED ou NON_MONTHLY). */
  flexCategoryIds: string[]
  watchlists: FlexWatchlist[]
  transactions: FlexInputTx[]
}

export type FlexCategoryResult = {
  categoryId: string | null
  spentCents: number
  /** Percentual do flex (22,2 = 22,2%), sem arredondamento. */
  pctOfFlex: number
  pace: number | null
  status: FlexStatus
}

export type FlexWatchResult = {
  categoryId: string
  spentCents: number
  limitCents: number
  /** Percentual do limite (80 = 80%), sem arredondamento. */
  pct: number
  status: FlexStatus
}

export type FlexResult = {
  flexCents: number
  spentCents: number
  /** `flex - gasto`; pode ser negativo. */
  remainingCents: number
  /** `gasto / (flex * dia / dias)`; `null` quando `flex = 0`. */
  pace: number | null
  idealSpentTodayCents: number
  byCategory: FlexCategoryResult[]
  watch: FlexWatchResult[]
}
