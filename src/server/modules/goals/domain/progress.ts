/** Progresso de uma meta: função pura, com "hoje" e o ritmo de aportes injetados. */
import { addMonthsClamped, fullMonthsBetween, toDateKey } from './calendar'

export type GoalProgress = {
  goalId: string
  /** 0..100 com 1 casa, truncado (só chega a 100 quando a meta foi atingida). */
  percent: number
  remainingCents: number
  /** Para atingir até `targetDate`; `null` sem data. */
  monthlyNeededCents: number | null
  /** `YYYY-MM-DD`. */
  etaDate: string | null
  onTrack: boolean | null
}

export interface ProgressInput {
  goalId: string
  targetCents: number
  savedCents: number
  targetDate: Date | null
  /** Ritmo médio mensal de aportes; `null` = desconhecido (não há histórico persistido). */
  monthlyPaceCents: number | null
  /** Dia de calendário de hoje (meio-dia UTC). */
  today: Date
  /**
   * Previsão vinda de outra engine (quitação de dívida). Quando presente (inclusive `null`),
   * substitui o cálculo por ritmo.
   */
  externalEtaDate?: Date | null
}

export function computeGoalProgress(input: ProgressInput): GoalProgress {
  const { goalId, targetCents, targetDate, monthlyPaceCents, today, externalEtaDate } = input
  const saved = Math.max(0, input.savedCents)
  const remaining = Math.max(0, targetCents - saved)
  const reached = remaining === 0
  const percent = targetCents > 0 ? Math.min(100, Math.floor((saved * 1000) / targetCents) / 10) : 0

  let monthlyNeeded: number | null = null
  if (targetDate) {
    const months = Math.max(1, fullMonthsBetween(today, targetDate))
    monthlyNeeded = Math.ceil(remaining / months)
  }

  let eta: Date | null = null
  if (!reached) {
    if (externalEtaDate !== undefined) eta = externalEtaDate
    else if (monthlyPaceCents !== null && monthlyPaceCents > 0) {
      eta = addMonthsClamped(today, Math.ceil(remaining / monthlyPaceCents))
    }
  }

  let onTrack: boolean | null = null
  if (targetDate) {
    if (reached) onTrack = true
    else if (targetDate.getTime() < today.getTime()) onTrack = false
    else if (eta) onTrack = eta.getTime() <= targetDate.getTime()
    else if (externalEtaDate === undefined && monthlyPaceCents !== null) onTrack = false // ritmo zero
  }

  return {
    goalId,
    percent,
    remainingCents: remaining,
    monthlyNeededCents: monthlyNeeded,
    etaDate: eta ? toDateKey(eta) : null,
    onTrack,
  }
}
