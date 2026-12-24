import type { AvailableInput, AvailableResult, DueItem } from './available.types'
import { buildCashSeries } from './cash-series'
import { cyclePosition, daysBetween } from './cycle'
import { BudgetError } from './errors'
import { computeSqueeze } from './squeeze'

export type {
  AvailableInput,
  AvailableResult,
  CashAccount,
  CashSeriesPoint,
  DateStr,
  DueItem,
  SqueezeResult,
} from './available.types'

function assertCents(value: number, field: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new BudgetError('BUDGET_INVALID_INPUT', 'Valores devem ser centavos inteiros.', { field })
  }
}

function validate(input: AvailableInput): void {
  daysBetween(input.today, input.today) // formato e existência da data
  if (input.nextIncomeDate !== null) daysBetween(input.today, input.nextIncomeDate)
  assertCents(input.flexCents, 'flexCents')
  assertCents(input.spentFlexCents, 'spentFlexCents')
  assertCents(input.cushionCents, 'cushionCents')
  for (const account of input.accounts) {
    assertCents(account.balanceCents, 'balanceCents')
    assertCents(account.overdraftLimitCents, 'overdraftLimitCents')
  }
  for (const item of input.items) {
    daysBetween(input.today, item.date)
    assertCents(item.amountCents, 'amountCents')
    if (item.amountCents < 0) {
      throw new BudgetError('BUDGET_INVALID_INPUT', 'O valor de um item deve ser positivo.', {
        field: 'amountCents',
      })
    }
  }
}

function breakdownOf(
  balanceCents: number,
  items: readonly DueItem[],
  cycleEnd: string,
): AvailableResult['cashBreakdown'] {
  const breakdown = {
    balanceCents,
    inflowsCents: 0,
    statementsCents: 0,
    fixedCents: 0,
    installmentsCents: 0,
    taxCents: 0,
  }
  const outflowKey = {
    PLANNED_TX: 'fixedCents',
    STATEMENT: 'statementsCents',
    LOAN_INSTALLMENT: 'installmentsCents',
    TAX: 'taxCents',
  } as const
  for (const item of items) {
    if (item.date > cycleEnd) continue // a renda e as contas do próximo ciclo ficam de fora
    breakdown[item.kind === 'INFLOW' ? 'inflowsCents' : outflowKey[item.source]] += item.amountCents
  }
  return breakdown
}

/**
 * Engine Disponível (FC2-F3-02; spec §5.1). Pura e determinística: `today` e tudo mais vêm na
 * entrada. O cheque especial entra só no `disponivelAgora` e na faixa do gráfico, nunca no
 * caixa do ciclo nem no `livre`.
 */
export function computeAvailable(input: AvailableInput): AvailableResult {
  validate(input)
  const { today, items, flexCents, spentFlexCents, nextIncomeDate } = input
  const cycle = cyclePosition(today, input.cycle)

  const balanceCents = input.accounts.reduce((sum, a) => sum + a.balanceCents, 0)
  const overdraftCents = input.accounts.reduce((sum, a) => sum + a.overdraftLimitCents, 0)

  const cashBreakdown = breakdownOf(balanceCents, items, cycle.end)
  const cashEndOfCycleCents =
    cashBreakdown.balanceCents +
    cashBreakdown.inflowsCents -
    cashBreakdown.statementsCents -
    cashBreakdown.fixedCents -
    cashBreakdown.installmentsCents -
    cashBreakdown.taxCents

  const flexLeft = flexCents - spentFlexCents
  const cashLeft = cashEndOfCycleCents - input.cushionCents
  const limitedBy = flexLeft <= cashLeft ? 'flex' : 'caixa'
  const freeCents = Math.min(flexLeft, cashLeft)
  // `|| 0` evita `-0`.
  const perDayCents = Math.trunc(freeCents / cycle.daysRemaining) || 0
  const pace =
    flexCents > 0 ? (spentFlexCents * cycle.daysInCycle) / (flexCents * cycle.dayIndex) : null

  const squeeze = computeSqueeze({
    today,
    nextIncomeDate,
    balanceCents,
    overdraftCents,
    items,
  })
  const mode = squeeze !== null && squeeze.shortfallCents > 0 ? 'APERTO' : 'NORMAL'

  // Limiares da aura (RN-08, v1).
  const state =
    mode === 'APERTO' || freeCents < 0 || cashEndOfCycleCents < 0
      ? 'hot'
      : (pace !== null && pace > 1) || limitedBy === 'caixa'
        ? 'tense'
        : 'calm'

  const floorCents = 0 - overdraftCents
  const series = buildCashSeries({
    today,
    cycleEnd: cycle.end,
    nextIncomeDate,
    balanceCents,
    floorCents,
    items,
  })

  return {
    mode,
    state,
    cycle,
    cashEndOfCycleCents,
    cashBreakdown,
    freeCents,
    perDayCents,
    limitedBy,
    pace,
    squeeze,
    ...series,
    floorCents,
    overdraftUse: input.accounts
      .filter((a) => a.overdraftLimitCents > 0 || a.balanceCents < 0)
      .map((a) => ({
        accountId: a.id,
        usedCents: Math.max(0, -a.balanceCents),
        limitCents: a.overdraftLimitCents,
      })),
  }
}
