import type { AccountType } from '@/server/modules/accounts'
import { selectOutstanding } from '@/server/modules/recurring'
import { computeAvailable } from '../domain/available'
import type { AvailableResult, DueItem } from '../domain/available.types'
import type { CycleMode } from '../domain/cycle'
import { buildDueItems, readLimit } from '../domain/due-items'
import { uncoveredLimitsCents, type LimitsResult } from '../domain/limits'
import { getFlex } from './get-flex'
import type { AvailableDeps } from './ports'
import type { BudgetAssumption } from './shared'

/** Contas que formam o caixa (INVESTMENT e CREDIT_CARD ficam fora). */
export const AVAILABLE_ACCOUNT_TYPES = [
  'CHECKING',
  'SAVINGS',
  'WALLET',
  'BUSINESS',
] as const satisfies readonly AccountType[]

export type OutstandingDueItem = DueItem & { daysOverdue: number }

/** Resultado da engine mais o que a tela Hoje mostra sem recalcular. Serializável em JSON. */
export interface AvailableView extends AvailableResult {
  today: string
  nextIncomeDate: string | null
  budget: {
    /**
     * `true` enquanto o ciclo não foi gravado. Sem ciclo anterior para herdar, a engine recebe
     * flex e gasto zerados.
     */
    isVirtual: boolean
    mode: CycleMode
    flexCents: number
    /** Gasto flex real do ciclo (mesmo com o orçamento virtual). */
    spentFlexCents: number
    cushionCents: number
    assumptions: BudgetAssumption[]
  }
  /** Previstos, faturas e parcelas até `max(fim do ciclo, renda)`, por vencimento. */
  dueItems: DueItem[]
  /** Saídas e entradas vencidas (previstos só além da tolerância da série). */
  outstanding: OutstandingDueItem[]
  /** Os limites do ciclo e quanto os restantes passam do livre (FC2-EX-38). */
  limits: LimitsResult & { uncoveredCents: number }
}

const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

export async function getAvailable(
  userId: string,
  input: { today: string },
  deps: AvailableDeps,
): Promise<AvailableView> {
  const { today } = input
  const [flex, accounts] = await Promise.all([
    getFlex(userId, { today }, deps.budget),
    deps.reader.listCashAccounts(userId),
  ])
  const accountIds = accounts.map((account) => account.id)
  const nextIncomeDate = await deps.reader.findNextIncomeDate(userId, accountIds)
  const horizon =
    nextIncomeDate !== null && nextIncomeDate > flex.cycle.end ? nextIncomeDate : flex.cycle.end
  const until = readLimit(horizon)

  const [planned, statements, obligations] = await Promise.all([
    deps.reader.listPlanned(userId, { accountIds, until }),
    deps.reader.listStatements(userId, { until }),
    deps.listDebtObligations(userId, { until: noon(until), now: noon(today) }),
  ])
  const loanIds = [...new Set(planned.flatMap((row) => row.series?.loanId ?? []))]
  const settled =
    loanIds.length > 0 ? await deps.reader.listSettledInstallments(userId, loanIds) : []

  const items = buildDueItems({
    today,
    horizon,
    cashAccountIds: accountIds,
    planned,
    statements,
    settled,
    obligations: obligations.map((o) => ({
      loanId: o.loanId,
      loanName: o.loanName,
      number: o.number,
      installmentCount: o.installmentCount,
      dueDate: o.dueDate.toISOString().slice(0, 10),
      amountDueNowCents: o.amountDueNow,
    })),
  })

  // Ciclo virtual com herança vale como definido; só sem ciclo anterior o flex é zero.
  const undefinedBudget = flex.isVirtual && flex.inheritedFrom === null
  const flexCents = undefinedBudget ? 0 : flex.flexCents
  const result = computeAvailable({
    today,
    cycle: { start: flex.cycle.start, end: flex.cycle.end },
    nextIncomeDate,
    accounts: accounts.map((account) => ({
      id: account.id,
      balanceCents: account.balanceClearedCents + account.balancePendingCents,
      overdraftLimitCents: account.overdraftLimitCents,
    })),
    items,
    flexCents,
    spentFlexCents: undefinedBudget ? 0 : flex.spentCents,
    cushionCents: flex.cushionCents,
  })

  const tolerance = new Map(planned.map((row) => [row.id, row.series?.dayTolerance]))
  return {
    ...result,
    today,
    nextIncomeDate,
    limits: {
      ...flex.limits,
      uncoveredCents: uncoveredLimitsCents(flex.limits, result.freeCents),
    },
    budget: {
      isVirtual: flex.isVirtual,
      mode: flex.mode,
      flexCents,
      spentFlexCents: flex.spentCents,
      cushionCents: flex.cushionCents,
      assumptions: flex.assumptions,
    },
    dueItems: items,
    // Fatura e parcela vencem sem tolerância; previsto segue a da série (padrão 3 dias).
    outstanding: selectOutstanding(
      items.map((item) => ({
        ...item,
        dayTolerance: tolerance.has(item.id) ? tolerance.get(item.id) : 0,
      })),
      today,
    ).map(({ dayTolerance, ...item }) => {
      void dayTolerance
      return item
    }),
  }
}
