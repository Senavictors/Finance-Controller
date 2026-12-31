import { getBudgetCycle } from '@/server/modules/budget'
import { computeTransportOverview, type TransportOverview } from '../domain/overview'
import type { TransportOverviewDeps } from './ports'

const isoOf = (date: Date) => date.toISOString().slice(0, 10)

/** `today` é o dia de São Paulo (`calendarDayInZone`). Somente leitura. */
export async function getTransportOverview(
  userId: string,
  input: { today: string },
  deps: TransportOverviewDeps,
): Promise<TransportOverview> {
  const budget = await getBudgetCycle(userId, { today: input.today }, deps.budget)
  const { start, end } = budget.cycle
  const [categories, rows, rules] = await Promise.all([
    deps.categories.listCategories(userId),
    deps.budget.repo.listCycleTransactions(userId, { start, end, today: input.today }),
    deps.income.listIncomeRules({ userId }, { activeOnly: true }),
  ])
  return computeTransportOverview({
    today: input.today,
    cycle: budget.cycle,
    categories,
    lines: budget.lines,
    rows,
    incomeRules: rules.map((rule) => ({
      perDayCents: rule.perDayCents,
      weekdays: rule.weekdays,
      extraDaysOff: rule.extraDaysOff,
      attendanceOverrides: rule.attendanceOverrides,
      startDate: isoOf(rule.startDate),
      endDate: rule.endDate ? isoOf(rule.endDate) : null,
    })),
  })
}
