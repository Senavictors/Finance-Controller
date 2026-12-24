import { describe, expect, it } from 'vitest'
import { addMonthsClamped, businessDay, fullMonthsBetween, isCalendarDate } from './calendar'
import { GoalError, isGoalError } from './errors'
import {
  applyContribution,
  assertGoalDate,
  assertPositiveCents,
  compareGoals,
  debtProgressValues,
  normalizeGoalName,
  planPriorityOrder,
  statusForSaved,
} from './rules'
import type { GoalRecord } from './types'

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const code = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return isGoalError(error) ? error.code : 'OTHER'
  }
  return undefined
}
const goal = {
  kind: 'RESERVE',
  status: 'ACTIVE',
  currentCents: 1000,
  targetCents: 2000,
} as const

describe('calendário', () => {
  it('hoje é o dia de São Paulo, ao meio-dia UTC', () => {
    expect(businessDay(new Date('2026-10-06T02:00:00.000Z'))).toEqual(day('2026-10-05'))
  })
  it('soma meses com clamp e conta meses completos', () => {
    expect(addMonthsClamped(day('2027-01-31'), 1)).toEqual(day('2027-02-28'))
    expect(fullMonthsBetween(day('2026-10-05'), day('2027-04-05'))).toBe(6)
    expect(fullMonthsBetween(day('2026-10-05'), day('2027-04-04'))).toBe(5)
    expect(fullMonthsBetween(day('2026-10-05'), day('2025-01-01'))).toBe(0)
  })
  it('reconhece só meio-dia UTC', () => {
    expect(isCalendarDate(day('2026-10-05'))).toBe(true)
    expect(isCalendarDate(new Date('2026-10-05T00:00:00Z'))).toBe(false)
    expect(isCalendarDate(new Date('x'))).toBe(false)
    expect(code(() => assertGoalDate(new Date('x'), 'date'))).toBe('GOAL_INVALID_INPUT')
  })
})

describe('validações', () => {
  it('valor alvo zero, negativo, fracionário ou ausente é rejeitado', () => {
    for (const value of [0, -1, 1.5, undefined, 3_000_000_000]) {
      expect(code(() => assertPositiveCents(value, 'targetCents'))).toBe('GOAL_INVALID_INPUT')
    }
    expect(assertPositiveCents(1, 'x')).toBe(1)
  })
  it('nome vazio ou longo é rejeitado', () => {
    expect(normalizeGoalName('  Viagem ')).toBe('Viagem')
    expect(code(() => normalizeGoalName('  '))).toBe('GOAL_INVALID_INPUT')
    expect(code(() => normalizeGoalName('a'.repeat(81)))).toBe('GOAL_INVALID_INPUT')
  })
  it('erro carrega categoria', () => {
    expect(new GoalError('GOAL_NOT_FOUND', 'x').category).toBe('NOT_FOUND')
  })
})

describe('aportes', () => {
  it('soma, conclui ao atingir e reabre na retirada', () => {
    expect(applyContribution(goal, 1000)).toEqual({ currentCents: 2000, status: 'DONE' })
    expect(applyContribution({ ...goal, status: 'DONE', currentCents: 2000 }, -1)).toEqual({
      currentCents: 1999,
      status: 'ACTIVE',
    })
  })
  it('desejo nunca conclui por aporte (DONE significa comprado)', () => {
    expect(applyContribution({ ...goal, kind: 'WISH' }, 5000).status).toBe('ACTIVE')
  })
  it('rejeita retirada maior que o poupado, zero, fração e estouro', () => {
    expect(code(() => applyContribution(goal, -1001))).toBe('INSUFFICIENT_SAVED')
    expect(code(() => applyContribution(goal, 0))).toBe('GOAL_INVALID_INPUT')
    expect(code(() => applyContribution(goal, 1.5))).toBe('GOAL_INVALID_INPUT')
    expect(code(() => applyContribution(goal, 2_000_000_000))).toBe('GOAL_INVALID_INPUT')
  })
  it('rejeita quitação, arquivada e desejo comprado', () => {
    expect(code(() => applyContribution({ ...goal, kind: 'DEBT_PAYOFF' }, 1))).toBe(
      'GOAL_DERIVED_VALUE',
    )
    expect(code(() => applyContribution({ ...goal, status: 'ARCHIVED' }, 1))).toBe(
      'GOAL_NOT_ACTIVE',
    )
    expect(code(() => applyContribution({ ...goal, kind: 'WISH', status: 'DONE' }, 1))).toBe(
      'GOAL_NOT_ACTIVE',
    )
  })
  it('arquivada mantém o status', () => {
    expect(statusForSaved('RESERVE', 'ARCHIVED', 10, 1)).toBe('ARCHIVED')
  })
})

describe('quitação', () => {
  it('principal 1.000.000 e saldo 700.000: poupado 300.000', () => {
    const debt = {
      principalCents: 1_000_000,
      outstandingCents: 700_000,
      paidOff: false,
      payoffDate: null,
    }
    expect(debtProgressValues(debt)).toEqual({ targetCents: 1_000_000, savedCents: 300_000 })
    expect(debtProgressValues({ ...debt, paidOff: true }).savedCents).toBe(1_000_000)
    expect(debtProgressValues({ ...debt, outstandingCents: 2_000_000 }).savedCents).toBe(0)
  })
})

describe('ordem de prioridades', () => {
  const goals = [
    { id: 'a', status: 'ACTIVE' as const, priority: 1 },
    { id: 'b', status: 'ACTIVE' as const, priority: 2 },
    { id: 'done', status: 'DONE' as const, priority: 3 },
    { id: 'old', status: 'ARCHIVED' as const, priority: 3 },
  ]
  it('reescreve 1..n e empurra as inativas para o fim, sem duplicatas', () => {
    expect(planPriorityOrder(goals, ['b', 'a'])).toEqual([
      { id: 'b', priority: 1 },
      { id: 'a', priority: 2 },
      { id: 'done', priority: 3 },
      { id: 'old', priority: 4 },
    ])
  })
  it('rejeita repetição, falta, inativa e id estranho', () => {
    for (const ids of [['a', 'a'], ['a'], ['a', 'done'], ['a', 'x'], ['a', 'b', 'x']]) {
      expect(code(() => planPriorityOrder(goals, ids))).toBe('GOAL_INVALID_ORDER')
    }
  })
  it('ordena por tipo, prioridade, criação e id', () => {
    const make = (id: string, kind: GoalRecord['kind'], priority: number, created: string) =>
      ({ id, kind, priority, createdAt: day(created) }) as GoalRecord
    const list = [
      make('w', 'WISH', 0, '2026-01-01'),
      make('p2', 'PRIORITY', 2, '2026-01-01'),
      make('r2', 'RESERVE', 0, '2026-02-01'),
      make('p1', 'PRIORITY', 1, '2026-03-01'),
      make('r1b', 'RESERVE', 0, '2026-01-01'),
      make('r1a', 'RESERVE', 0, '2026-01-01'),
      make('d', 'DEBT_PAYOFF', 0, '2026-01-01'),
    ]
    expect(list.sort(compareGoals).map((g) => g.id)).toEqual([
      'r1a',
      'r1b',
      'r2',
      'p1',
      'p2',
      'd',
      'w',
    ])
  })
})
