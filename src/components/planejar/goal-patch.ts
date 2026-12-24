/** Corpo de `PATCH /api/goals/[id]` só com o que mudou, e os valores anteriores (Desfazer). */
import type { GoalView } from '@/server/modules/goals'

export interface GoalEditState {
  name: string
  targetCents: number
  /** `YYYY-MM-DD` ou vazio. */
  targetDate: string
  loanId: string
}

export function buildGoalPatch(goal: GoalView, form: GoalEditState) {
  const patch: Record<string, unknown> = {}
  const previous: Record<string, unknown> = {}
  const change = (key: string, value: unknown, before: unknown) => {
    patch[key] = value
    previous[key] = before
  }

  if (form.name.trim() !== goal.name) change('name', form.name.trim(), goal.name)
  if ((form.targetDate || null) !== goal.targetDate) {
    change('targetDate', form.targetDate || null, goal.targetDate)
  }
  // Na quitação o alvo vem da dívida.
  if (goal.kind === 'DEBT_PAYOFF') {
    if (form.loanId !== (goal.loanId ?? '')) {
      patch.loanId = form.loanId
      if (goal.loanId) previous.loanId = goal.loanId
    }
  } else if (form.targetCents !== goal.targetCents) {
    change('targetCents', form.targetCents, goal.targetCents)
  }
  return { patch, previous }
}
