import { cyclePosition } from './cycle'
import { BudgetError } from './errors'
import type {
  FlexCategoryResult,
  FlexInput,
  FlexInputTx,
  FlexResult,
  FlexStatus,
  FlexWatchResult,
} from './types'

export type { FlexInput, FlexInputTx, FlexResult } from './types'

/** Limite próprio (watchlist): aviso a partir de 80% e estouro a partir de 100%. */
export const WATCH_WARN_PCT = 80
export const WATCH_OVER_PCT = 100

export interface FlexOptions {
  /** Categoria sem limite próprio: aviso ACIMA deste percentual do flex. Padrão 40. */
  warnAbovePct?: number
  /** Categoria sem limite próprio: estouro ACIMA deste percentual do flex. Padrão 60. */
  overAbovePct?: number
}

/** Gasto que consome o flex: despesa realizada, no ciclo, em categoria flex ou sem categoria. */
function countsAsFlex(tx: FlexInputTx, input: FlexInput, flexIds: ReadonlySet<string>): boolean {
  return (
    tx.kind === 'EXPENSE' &&
    tx.status !== 'PLANNED' &&
    !tx.excludeFromBudget &&
    tx.date >= input.cycle.start &&
    tx.date <= input.cycle.end &&
    (tx.categoryId === null || flexIds.has(tx.categoryId))
  )
}

function assertCents(value: number, field: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new BudgetError('BUDGET_INVALID_INPUT', 'Valores devem ser centavos inteiros.', { field })
  }
}

/** Status contra um limite próprio, em aritmética inteira (sem erro de ponto flutuante). */
export function limitStatus(spentCents: number, limitCents: number): FlexStatus {
  if (limitCents <= 0) return spentCents > 0 ? 'OVER' : 'OK'
  if (spentCents * 100 >= limitCents * WATCH_OVER_PCT) return 'OVER'
  return spentCents * 100 >= limitCents * WATCH_WARN_PCT ? 'WARN' : 'OK'
}

function shareStatus(spentCents: number, flexCents: number, options: FlexOptions): FlexStatus {
  if (flexCents <= 0) return spentCents > 0 ? 'OVER' : 'OK'
  if (spentCents * 100 > flexCents * (options.overAbovePct ?? 60)) return 'OVER'
  return spentCents * 100 > flexCents * (options.warnAbovePct ?? 40) ? 'WARN' : 'OK'
}

function percentOf(part: number, total: number): number {
  return total > 0 ? (part * 100) / total : 0
}

/**
 * Orçamento Flex do ciclo (ADR-022, spec §5.1). `ritmo = gasto / (flex * dia / dias)`.
 * Categoria com watchlist usa o limite próprio para ritmo e status; sem limite, o ritmo é
 * contra o flex inteiro e o status vem do percentual do flex.
 */
export function computeFlex(input: FlexInput, options: FlexOptions = {}): FlexResult {
  assertCents(input.flexCents, 'flexCents')
  const { dayIndex, daysInCycle } = cyclePosition(input.today, input.cycle)
  const flexIds = new Set(input.flexCategoryIds)

  const byId = new Map<string | null, number>()
  let spentCents = 0
  for (const tx of input.transactions) {
    if (!countsAsFlex(tx, input, flexIds)) continue
    assertCents(tx.amountCents, 'amountCents')
    spentCents += tx.amountCents
    byId.set(tx.categoryId, (byId.get(tx.categoryId) ?? 0) + tx.amountCents)
  }

  const paceAgainst = (spent: number, reference: number): number | null =>
    reference > 0 ? (spent * daysInCycle) / (reference * dayIndex) : null

  const watch: FlexWatchResult[] = input.watchlists.map((item) => {
    const members = item.memberCategoryIds ?? [item.categoryId]
    const spent = [...new Set(members)].reduce((sum, id) => sum + (byId.get(id) ?? 0), 0)
    return {
      categoryId: item.categoryId,
      spentCents: spent,
      limitCents: item.limitCents,
      pct: percentOf(spent, item.limitCents),
      status: limitStatus(spent, item.limitCents),
    }
  })
  const watched = new Map(watch.map((item) => [item.categoryId, item]))

  const byCategory: FlexCategoryResult[] = [...byId.entries()]
    .sort(([idA, a], [idB, b]) => b - a || (idA ?? '\uffff').localeCompare(idB ?? '\uffff'))
    .map(([categoryId, spent]) => {
      const own = categoryId === null ? undefined : watched.get(categoryId)
      return {
        categoryId,
        spentCents: spent,
        pctOfFlex: percentOf(spent, input.flexCents),
        pace: own
          ? paceAgainst(own.spentCents, own.limitCents)
          : paceAgainst(spent, input.flexCents),
        status: own ? own.status : shareStatus(spent, input.flexCents, options),
      }
    })

  return {
    flexCents: input.flexCents,
    spentCents,
    remainingCents: input.flexCents - spentCents,
    pace: paceAgainst(spentCents, input.flexCents),
    idealSpentTodayCents: Math.floor((input.flexCents * dayIndex) / daysInCycle),
    byCategory,
    watch,
  }
}
