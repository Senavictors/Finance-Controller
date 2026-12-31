/**
 * Composição da tela Planejar (FC2-F3-05): junta renda, DAS, teto MEI, séries, dívidas, Flex,
 * metas e atrasados num DTO serializável (`PlanView`). Nada é recalculado aqui além das funções
 * puras de apresentação (alocação, custo de vida e sugestão do Flex). Cada fonte que falha vira
 * estado vazio e é listada em `unavailable`; fonte sem dados vira estado vazio, sem erro.
 *
 * Sem desconto em dobro na sugestão do Flex: parcelas de compra no CARTÃO já consomem o flex pela
 * data de cada parcela, então `installmentsCents` só tem parcelas de EMPRÉSTIMO (módulo `debts`).
 * Subtraem-se ainda as séries `BILL`/`SUBSCRIPTION`, o DAS, a provisão de não mensais e o colchão.
 * As linhas `FIXED` do orçamento não são somadas: repetiriam séries, parcelas e DAS.
 */
import {
  INSTALLMENT_KINDS,
  type InstallmentDetail,
  type ListDebtsResult,
  type LoanKind,
} from '@/server/modules/debts'
import type { GoalView } from '@/server/modules/goals'
import {
  projectDasEvents,
  type IncomeProjection,
  type MeiProfileRecord,
  type MeiStatus,
} from '@/server/modules/income'
import {
  expandRRule,
  type OutstandingItem,
  type SeriesKind,
  type SeriesView,
} from '@/server/modules/recurring'

import { computeAllocation, type AllocationResult } from '../domain/allocation'
import { addCalendarDays } from '../domain/cash-series'
import { resolveCycle, type ResolvedCycle } from '../domain/cycle'
import type { LimitsResult, SpendingLimit } from '../domain/limits'
import { computeLivingCost, type LivingCostResult } from '../domain/living-cost'
import { explainFlexSuggestion, type FlexSuggestion } from '../domain/suggest-flex'
import type { FlexStatus } from '../domain/types'
import { getFlex, type FlexView } from './get-flex'
import type { BudgetDeps } from './ports'

export type PlanSource =
  | 'BUDGET'
  | 'INCOME'
  | 'MEI'
  | 'RECURRING'
  | 'OUTSTANDING'
  | 'DEBTS'
  | 'GOALS'
  | 'ACCOUNTS'

export interface PlanIncomeReader {
  listIncomeRules(
    ctx: { userId: string },
    opts?: { activeOnly?: boolean },
  ): Promise<ReadonlyArray<{ id: string; payDay: number; perDayCents: number }>>
  projectIncome(ctx: { userId: string }, input: { from: Date; to: Date }): Promise<IncomeProjection>
  getMeiProfile(ctx: { userId: string }): Promise<MeiProfileRecord | null>
  getMeiStatus(ctx: { userId: string }, input?: { now?: Date }): Promise<MeiStatus>
}

export interface PlanAccount {
  id: string
  name: string
  type: string
  isArchived: boolean
}

export interface PlanCategory {
  id: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  isArchived: boolean
}

export interface PlanDeps {
  budget: BudgetDeps
  income: PlanIncomeReader
  listSeries(userId: string, today: string): Promise<SeriesView[]>
  listOutstanding(userId: string, today: string): Promise<OutstandingItem[]>
  listDebts(userId: string, now: Date): Promise<ListDebtsResult>
  listDebtInstallments(userId: string, loanId: string, now: Date): Promise<InstallmentDetail[]>
  listGoals(userId: string, now: Date): Promise<GoalView[]>
  listAccounts(userId: string): Promise<PlanAccount[]>
  listCategories(userId: string): Promise<PlanCategory[]>
}

export interface PlanIncomeEvent {
  ruleName: string
  /** `YYYY-MM-DD`. */
  paymentDate: string
  baseCents: number
  presentialDays: number
  perDayCents: number
  additionalCents: number
  /** Previsto, ou o valor real quando já recebido (RN-04). */
  totalCents: number
  received: boolean
}

export interface PlanSeries {
  id: string
  name: string
  kind: SeriesKind
  /** Módulo do valor. */
  amountCents: number
  nextDate: string | null
  accountName: string | null
}

export interface PlanDebt {
  id: string
  name: string
  kind: LoanKind
  /** Fração mensal. */
  monthlyRate: number
  outstandingCents: number
  monthlyCostCents: number
  /** Parcelas deste ciclo (pagas ou não). */
  cycleInstallmentCents: number
  payoffDate: string | null
  overdueCount: number
  overdueCents: number
  /** Contrato parcelado: pode virar meta de quitação. */
  linkable: boolean
}

export interface PlanFlexCategory {
  categoryId: string | null
  name: string
  icon: string | null
  colorKey: string | null
  spentCents: number
  /** Limite da linha FLEX; `null` sem planejado. */
  plannedCents: number | null
  /** Percentual do flex (quando não há planejado). */
  pctOfFlex: number
  status: FlexStatus
}

export interface PlanWatch {
  categoryId: string
  name: string
  spentCents: number
  limitCents: number
  pct: number
  status: FlexStatus
}

export type PlanLimit = SpendingLimit & {
  /** Nome da categoria do limite; `null` em `rest`. */
  categoryName: string | null
}

export type PlanLimits = Omit<LimitsResult, 'items' | 'restCategories'> & {
  items: PlanLimit[]
  restCategories: Array<{ categoryId: string | null; name: string; spentCents: number }>
}

export interface PlanFlex {
  isVirtual: boolean
  inheritedFrom: string | null
  flexCents: number
  spentCents: number
  remainingCents: number
  cushionCents: number
  pace: number | null
  idealSpentTodayCents: number
  categories: PlanFlexCategory[]
  watchlists: PlanWatch[]
  limits: PlanLimits
  suggestion: FlexSuggestion | null
}

export interface PlanView {
  today: string
  cycle: ResolvedCycle
  income: {
    configured: boolean
    totalCents: number
    events: PlanIncomeEvent[]
  }
  das: { amountCents: number; dueDate: string } | null
  mei: {
    year: number
    accumulatedCents: number
    ceilingCents: number
    pct: number
    message: string | null
  } | null
  /** `null` sem renda prevista. */
  allocation: AllocationResult | null
  series: PlanSeries[]
  /** Contas e assinaturas com ocorrência no ciclo. */
  fixedCents: number
  outstanding: {
    id: string
    name: string
    amountCents: number
    date: string
    daysOverdue: number
    isIncome: boolean
  }[]
  debts: {
    items: PlanDebt[]
    totalOutstandingCents: number
    totalMonthlyCostCents: number
  }
  flex: PlanFlex | null
  livingCost: LivingCostResult
  goals: GoalView[]
  accounts: { id: string; name: string; type: string }[]
  categories: { id: string; name: string; type: 'INCOME' | 'EXPENSE' }[]
  unavailable: PlanSource[]
}

const HISTORY_CYCLES = 3
/** Margem para pagamentos deslocados por dia útil. */
const PAYMENT_SHIFT_DAYS = 7

const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const toIso = (date: Date) => date.toISOString().slice(0, 10)
const sum = <T>(items: readonly T[], value: (item: T) => number) =>
  items.reduce((total, item) => total + value(item), 0)

/** Data nominal (`payDay` no mês de agenda, limitado ao último dia). */
function nominalPayDate(scheduleMonth: string, payDay: number): string {
  const [year, month] = scheduleMonth.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${scheduleMonth}-${String(Math.min(payDay, lastDay)).padStart(2, '0')}`
}

function toPlanFlex(flex: FlexView): PlanFlex {
  const byId = new Map(flex.categories.map((category) => [category.id, category]))
  const watched = new Map(flex.watch.map((item) => [item.categoryId, item]))
  const nameOf = (id: string | null) =>
    id === null ? 'Sem categoria' : (byId.get(id)?.name ?? 'Sem categoria')

  const row = (categoryId: string | null, spent: number, pctOfFlex: number, status: FlexStatus) => {
    const category = categoryId === null ? undefined : byId.get(categoryId)
    const watch = categoryId === null ? undefined : watched.get(categoryId)
    return {
      categoryId,
      name: nameOf(categoryId),
      icon: category?.icon ?? null,
      colorKey: category?.colorKey ?? null,
      spentCents: watch?.spentCents ?? spent,
      plannedCents: watch?.limitCents ?? null,
      pctOfFlex,
      status: watch?.status ?? status,
    }
  }
  const spentIds = new Set(flex.byCategory.map((item) => item.categoryId))
  const categories = [
    ...flex.byCategory.map((item) =>
      row(item.categoryId, item.spentCents, item.pctOfFlex, item.status),
    ),
    // Planejadas sem gasto próprio ainda aparecem.
    ...flex.watch
      .filter((item) => !spentIds.has(item.categoryId))
      .map((item) => row(item.categoryId, item.spentCents, 0, item.status)),
  ]

  return {
    isVirtual: flex.isVirtual,
    inheritedFrom: flex.inheritedFrom,
    flexCents: flex.flexCents,
    spentCents: flex.spentCents,
    remainingCents: flex.remainingCents,
    cushionCents: flex.cushionCents,
    pace: flex.pace,
    idealSpentTodayCents: flex.idealSpentTodayCents,
    categories,
    watchlists: flex.watch.map((item) => ({ ...item, name: nameOf(item.categoryId) })),
    limits: {
      ...flex.limits,
      items: flex.limits.items.map((item) => ({
        ...item,
        categoryName: item.categoryId === null ? null : nameOf(item.categoryId),
      })),
      restCategories: flex.limits.restCategories.map((item) => ({
        ...item,
        name: nameOf(item.categoryId),
      })),
    },
    suggestion: null,
  }
}

/** Gasto flex dos ciclos fechados com movimento, do mais antigo ao mais recente. */
async function flexHistory(userId: string, start: string, deps: BudgetDeps): Promise<number[]> {
  const history: number[] = []
  let cursor = start
  for (let index = 0; index < HISTORY_CYCLES; index += 1) {
    const past = await getFlex(userId, { today: addCalendarDays(cursor, -1) }, deps)
    if (past.spentCents > 0) history.unshift(past.spentCents)
    cursor = past.cycle.start
  }
  return history
}

export async function getPlan(
  userId: string,
  input: { today: string },
  deps: PlanDeps,
): Promise<PlanView> {
  const { today } = input
  const now = noon(today)
  const ctx = { userId }
  const unavailable: PlanSource[] = []

  async function safe<T>(source: PlanSource, fallback: T, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      // Só o nome do erro: mensagens podem carregar dados do usuário.
      console.error(
        `[plan] fonte indisponível: ${source}:`,
        error instanceof Error ? error.name : 'unknown',
      )
      if (!unavailable.includes(source)) unavailable.push(source)
      return fallback
    }
  }

  const flexView = await safe<FlexView | null>('BUDGET', null, () =>
    getFlex(userId, { today }, deps.budget),
  )
  const cycle = flexView?.cycle ?? resolveCycle(today, { mode: 'CALENDAR_MONTH' })

  const [income, mei, series, outstanding, debts, goals, accounts, categories] = await Promise.all([
    safe('INCOME', { configured: false, events: [] as PlanIncomeEvent[] }, async () => {
      const rules = await deps.income.listIncomeRules(ctx, { activeOnly: true })
      if (rules.length === 0) return { configured: false, events: [] }
      const byRule = new Map(rules.map((rule) => [rule.id, rule]))
      const projection = await deps.income.projectIncome(ctx, {
        from: noon(addCalendarDays(cycle.start, -PAYMENT_SHIFT_DAYS)),
        to: noon(addCalendarDays(cycle.end, PAYMENT_SHIFT_DAYS)),
      })
      const events = projection.events.flatMap((event): PlanIncomeEvent[] => {
        const rule = byRule.get(event.ruleId)
        if (!rule) return []
        const nominal = nominalPayDate(event.scheduleMonth, rule.payDay)
        if (nominal < cycle.start || nominal > cycle.end) return []
        const status = event.transaction?.status
        const received = status === 'CLEARED' || status === 'RECONCILED'
        return [
          {
            ruleName: event.ruleName,
            paymentDate: event.dateKey,
            baseCents: event.base,
            presentialDays: event.presentialDays,
            perDayCents: rule.perDayCents,
            additionalCents: event.additional,
            totalCents: received ? event.transaction!.amount : event.total,
            received,
          },
        ]
      })
      return { configured: true, events }
    }),
    safe('MEI', { profile: null, status: null } as MeiSlice, async (): Promise<MeiSlice> => {
      const profile = await deps.income.getMeiProfile(ctx)
      if (!profile) return { profile: null, status: null }
      return { profile, status: await deps.income.getMeiStatus(ctx, { now }) }
    }),
    safe('RECURRING', { list: [] as SeriesView[], fixedCents: 0 }, async () => {
      const list = (await deps.listSeries(userId, today)).filter((item) => item.isActive)
      const fixedCents = sum(
        list.filter(
          (item) => (item.kind === 'BILL' || item.kind === 'SUBSCRIPTION') && !item.loanId,
        ),
        (item) => Math.abs(item.amount) * expandRRule(item, cycle.start, cycle.end).length,
      )
      return { list, fixedCents }
    }),
    safe('OUTSTANDING', [] as OutstandingItem[], () => deps.listOutstanding(userId, today)),
    safe('DEBTS', EMPTY_DEBTS, () => readDebts(userId, cycle, now, deps)),
    safe('GOALS', [] as GoalView[], () => deps.listGoals(userId, now)),
    safe('ACCOUNTS', [] as PlanAccount[], () => deps.listAccounts(userId)),
    safe('ACCOUNTS', [] as PlanCategory[], () => deps.listCategories(userId)),
  ])

  const dasEvents =
    mei.profile && mei.profile.dasAmountCents > 0
      ? projectDasEvents(mei.profile, noon(cycle.start), noon(cycle.end))
      : []
  const dasCents = sum(dasEvents, (event) => event.amountCents)
  const incomeCents = sum(income.events, (event) => event.totalCents)
  const nonMonthlyProvisionCents = flexView?.nonMonthlyProvisionCents ?? 0
  const installmentsCents = debts.cycleCents + debts.pastOverdueCents

  const history = flexView
    ? await safe('BUDGET', [] as number[], () => flexHistory(userId, cycle.start, deps.budget))
    : []
  const flex = flexView ? toPlanFlex(flexView) : null
  if (flex && incomeCents > 0) {
    flex.suggestion = explainFlexSuggestion({
      incomeCents,
      fixedCents: series.fixedCents,
      installmentsCents,
      dasCents,
      nonMonthlyProvisionCents,
      cushionCents: flex.cushionCents,
      minReserveCents: 0,
      recentFlexSpentCents: history,
    })
  }

  // Menos de 3 ciclos fechados: projeta o ciclo atual; sem gasto ainda, usa o que houver.
  const spent = flex?.spentCents ?? 0
  const average = history.length > 0 ? Math.floor(sum(history, (v) => v) / history.length) : 0
  const avgFlexSpentCents =
    history.length < HISTORY_CYCLES && spent > 0
      ? Math.round((spent * cycle.daysInCycle) / cycle.dayIndex)
      : average

  const accountNames = new Map(accounts.map((account) => [account.id, account.name]))

  return {
    today,
    cycle,
    income: { configured: income.configured, totalCents: incomeCents, events: income.events },
    das:
      dasEvents.length > 0 ? { amountCents: dasCents, dueDate: toIso(dasEvents[0].dueDate) } : null,
    mei: mei.status
      ? {
          year: mei.status.year,
          accumulatedCents: mei.status.accumulated,
          ceilingCents: mei.status.ceiling,
          pct: mei.status.pct,
          message: mei.status.message,
        }
      : null,
    allocation:
      incomeCents > 0
        ? computeAllocation({
            incomeCents,
            fixedCents: series.fixedCents,
            installmentsCents,
            dasCents,
            nonMonthlyProvisionCents,
            flexCents: flex?.flexCents ?? 0,
          })
        : null,
    series: series.list
      .map((item) => ({
        id: item.id,
        name: item.name,
        kind: item.kind,
        amountCents: Math.abs(item.amount),
        nextDate: item.nextDate,
        accountName: accountNames.get(item.accountId) ?? null,
      }))
      .sort(
        (a, b) =>
          (a.nextDate ?? '9999').localeCompare(b.nextDate ?? '9999') ||
          a.name.localeCompare(b.name),
      ),
    fixedCents: series.fixedCents,
    outstanding: outstanding.map((item) => ({
      id: item.id,
      name: item.seriesName ?? item.description,
      amountCents: Math.abs(item.amount),
      date: item.date,
      daysOverdue: item.daysOverdue,
      isIncome: item.isIncome,
    })),
    debts: {
      items: debts.items,
      totalOutstandingCents: debts.totalOutstandingCents,
      totalMonthlyCostCents: debts.totalMonthlyCostCents,
    },
    flex,
    livingCost: computeLivingCost({
      fixedCents: series.fixedCents,
      installmentsCents: debts.cycleCents,
      dasCents,
      nonMonthlyProvisionCents,
      avgFlexSpentCents,
      daysInCycle: cycle.daysInCycle,
      reserveSavedCents: sum(
        goals.filter((goal) => goal.kind === 'RESERVE' && goal.status !== 'ARCHIVED'),
        (goal) => goal.savedCents,
      ),
    }),
    goals,
    accounts: accounts
      .filter((account) => !account.isArchived)
      .map(({ id, name, type }) => ({ id, name, type })),
    categories: categories
      .filter((category) => !category.isArchived)
      .map(({ id, name, type }) => ({ id, name, type })),
    unavailable,
  }
}

type MeiSlice = { profile: MeiProfileRecord | null; status: MeiStatus | null }

interface DebtsSlice {
  items: PlanDebt[]
  totalOutstandingCents: number
  totalMonthlyCostCents: number
  cycleCents: number
  pastOverdueCents: number
}

const EMPTY_DEBTS: DebtsSlice = {
  items: [],
  totalOutstandingCents: 0,
  totalMonthlyCostCents: 0,
  cycleCents: 0,
  pastOverdueCents: 0,
}

async function readDebts(
  userId: string,
  cycle: ResolvedCycle,
  now: Date,
  deps: PlanDeps,
): Promise<DebtsSlice> {
  const { debts, totals } = await deps.listDebts(userId, now)
  let cycleCents = 0
  let pastOverdueCents = 0
  const items = await Promise.all(
    debts.map(async (debt): Promise<PlanDebt> => {
      const linkable = (INSTALLMENT_KINDS as readonly string[]).includes(debt.kind)
      const installments = linkable ? await deps.listDebtInstallments(userId, debt.id, now) : []
      let inCycle = 0
      for (const item of installments) {
        const due = toIso(item.dueDate)
        if (item.status === 'SKIPPED') continue
        if (due >= cycle.start && due <= cycle.end) {
          inCycle +=
            item.status === 'PAID' ? (item.paidAmountCents ?? item.amountCents) : item.amountDueNow
        } else if (due < cycle.start && item.status === 'OVERDUE') {
          pastOverdueCents += item.amountDueNow
        }
      }
      cycleCents += inCycle
      return {
        id: debt.id,
        name: debt.name,
        kind: debt.kind,
        monthlyRate: debt.monthlyRate,
        outstandingCents: debt.outstanding,
        monthlyCostCents: debt.monthlyInterestCost,
        cycleInstallmentCents: inCycle,
        payoffDate: debt.payoffDate ? toIso(debt.payoffDate) : null,
        overdueCount: debt.overdueCount,
        overdueCents: debt.overdueAmount,
        linkable,
      }
    }),
  )
  return {
    items: items.sort(
      (a, b) => b.monthlyRate - a.monthlyRate || b.outstandingCents - a.outstandingCents,
    ),
    totalOutstandingCents: totals.totalOutstanding,
    totalMonthlyCostCents: totals.totalMonthlyInterestCost,
    cycleCents,
    pastOverdueCents,
  }
}
