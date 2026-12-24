import { resolveCycle, type CycleMode, type ResolvedCycle } from '../domain/cycle'
import type { BudgetDeps, BudgetSettings } from './ports'

export type BudgetAssumptionCode =
  | 'NO_INCOME_RULE_CALENDAR_FALLBACK'
  | 'CYCLE_NOT_CONFIGURED'
  | 'CYCLE_INHERITED'

export interface BudgetAssumption {
  code: BudgetAssumptionCode
  message: string
}

export const ASSUMPTIONS: Record<BudgetAssumptionCode, BudgetAssumption> = {
  NO_INCOME_RULE_CALENDAR_FALLBACK: {
    code: 'NO_INCOME_RULE_CALENDAR_FALLBACK',
    message: 'Sem regra de renda ativa: o ciclo segue o mês calendário.',
  },
  CYCLE_NOT_CONFIGURED: {
    code: 'CYCLE_NOT_CONFIGURED',
    message: 'O orçamento deste ciclo ainda não foi definido.',
  },
  CYCLE_INHERITED: {
    code: 'CYCLE_INHERITED',
    message: 'Flex, colchão e linhas herdados do ciclo anterior.',
  },
}

export interface CurrentCycle {
  cycle: ResolvedCycle
  /** Modo efetivamente aplicado (pode ter caído para o mês calendário). */
  mode: CycleMode
  payDay: number | null
  settings: BudgetSettings
  assumptions: BudgetAssumption[]
}

/**
 * Ciclo corrente do usuário. O dia do pagamento vem da regra de renda ativa e vigente (a de maior
 * base; empate pelo id). Regra que ainda não começou só vale se nenhuma outra já começou; sem
 * regra, mês calendário.
 */
export async function resolveCurrentCycle(
  userId: string,
  today: string,
  deps: BudgetDeps,
): Promise<CurrentCycle> {
  const settings = await deps.repo.getSettings(userId)
  let payDay: number | null = null
  if (settings.cycleMode === 'INCOME_CYCLE') {
    const rules = await deps.income.listIncomeRules({ userId }, { activeOnly: true })
    const open = rules.filter(
      (rule) => !rule.endDate || rule.endDate.toISOString().slice(0, 10) >= today,
    )
    const started = open.filter((rule) => rule.startDate.toISOString().slice(0, 10) <= today)
    const current = (started.length > 0 ? started : open).sort(
      (a, b) => b.baseCents - a.baseCents || a.id.localeCompare(b.id),
    )[0]
    payDay = current?.payDay ?? null
  }
  const mode: CycleMode = payDay === null ? 'CALENDAR_MONTH' : 'INCOME_CYCLE'
  const fellBack = settings.cycleMode === 'INCOME_CYCLE' && payDay === null
  return {
    cycle: resolveCycle(today, { mode, payDay }),
    mode,
    payDay,
    settings,
    assumptions: fellBack ? [ASSUMPTIONS.NO_INCOME_RULE_CALENDAR_FALLBACK] : [],
  }
}
