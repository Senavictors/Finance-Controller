/** Regras puras de metas. */
import { isCalendarDate } from './calendar'
import { GoalError } from './errors'
import { MAX_GOAL_CENTS, type GoalKind, type GoalRecord, type GoalStatus } from './types'

export const MAX_GOAL_NAME = 80

export function normalizeGoalName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_GOAL_NAME) {
    throw new GoalError(
      'GOAL_INVALID_INPUT',
      `O nome deve ter de 1 a ${MAX_GOAL_NAME} caracteres.`,
      {
        field: 'name',
      },
    )
  }
  return trimmed
}

export function assertPositiveCents(value: number | undefined, field: string): number {
  if (value === undefined || !Number.isInteger(value) || value <= 0 || value > MAX_GOAL_CENTS) {
    throw new GoalError(
      'GOAL_INVALID_INPUT',
      'O valor deve ser um número inteiro de centavos maior que zero.',
      { field },
    )
  }
  return value
}

export function assertGoalDate(date: Date, field: string): Date {
  if (!isCalendarDate(date)) {
    throw new GoalError('GOAL_INVALID_INPUT', 'Data inválida.', { field })
  }
  return date
}

/**
 * Status pelo valor poupado. Só `RESERVE` e `PRIORITY` alternam entre `ACTIVE` e `DONE`: em
 * `WISH`, `DONE` significa comprado; em `DEBT_PAYOFF`, o status vem da dívida.
 */
export function statusForSaved(
  kind: GoalKind,
  status: GoalStatus,
  savedCents: number,
  targetCents: number,
): GoalStatus {
  if (status === 'ARCHIVED' || (kind !== 'RESERVE' && kind !== 'PRIORITY')) return status
  return savedCents >= targetCents ? 'DONE' : 'ACTIVE'
}

/** Aplica um aporte (positivo) ou retirada (negativo) e devolve o novo poupado e status. */
export function applyContribution(
  goal: Pick<GoalRecord, 'kind' | 'status' | 'currentCents' | 'targetCents'>,
  amountCents: number,
): { currentCents: number; status: GoalStatus } {
  if (goal.kind === 'DEBT_PAYOFF') {
    throw new GoalError(
      'GOAL_DERIVED_VALUE',
      'O progresso de uma meta de quitação vem da dívida e não aceita aportes.',
    )
  }
  if (goal.status === 'ARCHIVED' || (goal.kind === 'WISH' && goal.status === 'DONE')) {
    throw new GoalError('GOAL_NOT_ACTIVE', 'A meta está arquivada ou já foi comprada.')
  }
  if (!Number.isInteger(amountCents) || amountCents === 0) {
    throw new GoalError('GOAL_INVALID_INPUT', 'O valor deve ser um inteiro diferente de zero.', {
      field: 'amountCents',
    })
  }
  const currentCents = goal.currentCents + amountCents
  if (currentCents < 0) {
    throw new GoalError('INSUFFICIENT_SAVED', 'A retirada é maior que o valor poupado.')
  }
  if (currentCents > MAX_GOAL_CENTS) {
    throw new GoalError('GOAL_INVALID_INPUT', 'Valor acima do limite.', { field: 'amountCents' })
  }
  return {
    currentCents,
    status: statusForSaved(goal.kind, goal.status, currentCents, goal.targetCents),
  }
}

/** Situação da dívida ligada, já reduzida ao que a meta precisa. */
export interface DebtSnapshot {
  principalCents: number
  outstandingCents: number
  paidOff: boolean
  payoffDate: Date | null
}

export function debtProgressValues(debt: DebtSnapshot): {
  targetCents: number
  savedCents: number
} {
  const outstanding = debt.paidOff ? 0 : debt.outstandingCents
  return {
    targetCents: debt.principalCents,
    savedCents: Math.min(debt.principalCents, Math.max(0, debt.principalCents - outstanding)),
  }
}

/**
 * Nova ordem das metas `PRIORITY`. `orderedIds` deve conter exatamente as ativas; as demais
 * (concluídas e arquivadas) vão para depois, na ordem que tinham, para nunca haver duplicata.
 */
export function planPriorityOrder(
  goals: ReadonlyArray<Pick<GoalRecord, 'id' | 'status' | 'priority'>>,
  orderedIds: readonly string[],
): Array<{ id: string; priority: number }> {
  const active = new Set(goals.filter((g) => g.status === 'ACTIVE').map((g) => g.id))
  const unique = new Set(orderedIds)
  if (
    unique.size !== orderedIds.length ||
    unique.size !== active.size ||
    orderedIds.some((id) => !active.has(id))
  ) {
    throw new GoalError(
      'GOAL_INVALID_ORDER',
      'Informe todas as metas de prioridade ativas, sem repetições.',
    )
  }
  const rest = goals
    .filter((g) => !active.has(g.id))
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .map((g) => g.id)
  return [...orderedIds, ...rest].map((id, index) => ({ id, priority: index + 1 }))
}

const KIND_ORDER: Record<GoalKind, number> = { RESERVE: 0, PRIORITY: 1, DEBT_PAYOFF: 2, WISH: 3 }

/** Ordem de exibição: tipo, prioridade e criação. */
export function compareGoals(a: GoalRecord, b: GoalRecord): number {
  return (
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    a.priority - b.priority ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  )
}
