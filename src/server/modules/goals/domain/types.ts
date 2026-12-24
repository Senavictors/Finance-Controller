/**
 * Tipos do domínio de metas. Espelham o model `Goal` sem acoplar ao Prisma: dinheiro em
 * centavos inteiros e datas de calendário ao meio-dia UTC (ADR-002).
 */

export const GOAL_KINDS = ['RESERVE', 'PRIORITY', 'WISH', 'DEBT_PAYOFF'] as const
export type GoalKind = (typeof GOAL_KINDS)[number]

export type GoalStatus = 'ACTIVE' | 'DONE' | 'ARCHIVED'

/** Teto do `Int` do banco para valores em centavos. */
export const MAX_GOAL_CENTS = 2_000_000_000

export interface GoalRecord {
  id: string
  userId: string
  kind: GoalKind
  name: string
  targetCents: number
  /** Poupado. Em `DEBT_PAYOFF` é só um retrato: o valor exibido vem da dívida. */
  currentCents: number
  targetDate: Date | null
  /** Ordem 1..n das metas `PRIORITY`; 0 nos demais tipos. */
  priority: number
  accountId: string | null
  loanId: string | null
  categoryId: string | null
  status: GoalStatus
  notes: string | null
  createdAt: Date
  updatedAt: Date
}
