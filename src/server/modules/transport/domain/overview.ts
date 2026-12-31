/**
 * Visão do transporte no ciclo (FC2-EX-37, RN-02 a RN-09). Puro: `today` é parâmetro, centavos
 * inteiros, datas `YYYY-MM-DD`. Nenhuma soma fica para a tela ou para a tool.
 */
import { limitStatus } from '@/server/modules/budget/domain/flex'
import { toFlexTxs, type BudgetLedgerRow } from '@/server/modules/budget/domain/ledger-rows'
import type { BudgetBucket, FlexStatus } from '@/server/modules/budget/domain/types'
import { presentialDays, type AttendanceOverrides } from '@/server/modules/income/domain/calendar'
import { refundParts } from '@/server/modules/reports/domain/refund'
import { transportCategoryIds, transportRootId, type TransportCategory } from './categories'
import { purposeOf, type Purpose } from './purpose'

/** Regra de renda ativa, como o transporte precisa dela. */
export interface TransportIncomeRule {
  perDayCents: number
  /** 0 = domingo ... 6 = sábado. */
  weekdays: readonly number[]
  extraDaysOff: readonly string[]
  attendanceOverrides: AttendanceOverrides
  /** `YYYY-MM-DD`. */
  startDate: string
  endDate: string | null
}

export interface TransportLine {
  bucket: BudgetBucket
  categoryId: string | null
  plannedCents: number
  /** Peso da linha no ciclo (`BudgetLineView.cyclePlannedCents`). */
  cyclePlannedCents: number
}

export interface TransportOverviewInput {
  today: string
  cycle: { start: string; end: string; dayIndex: number; daysInCycle: number }
  categories: readonly TransportCategory[]
  lines: readonly TransportLine[]
  /** As mesmas linhas que o Flex lê (`listCycleTransactions`). */
  rows: readonly BudgetLedgerRow[]
  /** Só regras ativas. */
  incomeRules: readonly TransportIncomeRule[]
}

export interface TransportItem {
  id: string
  date: string
  description: string
  /** Já com as devoluções ligadas; negativo em estorno sem vínculo. */
  netCents: number
  purpose: Purpose | null
  suggested: Purpose | null
}

export interface TransportDays {
  total: number
  elapsed: number
  /** Conta hoje quando hoje é presencial. */
  remaining: number
  isTodayPresential: boolean
}

export interface TransportOverview {
  today: string
  cycle: { start: string; end: string; dayIndex: number; daysInCycle: number }
  limitCents: number | null
  status: FlexStatus | null
  spentCents: number
  spentTodayCents: number
  /** Pode ser negativo. */
  remainingCents: number | null
  byPurpose: { workCents: number; personalCents: number; unmarkedCents: number }
  days: TransportDays | null
  allowancePerDayCents: number | null
  averageWorkPerDayCents: number | null
  daysThatFit: number | null
  isPartial: boolean
  pendingCount: number
  /** Do dia mais recente para o mais antigo. */
  items: TransportItem[]
}

const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

/** RN-06: união dos dias das regras que valem; a vigência decide se a regra entra, sem cortar. */
function presentialDates(input: TransportOverviewInput): Set<string> | null {
  const { start, end } = input.cycle
  const rules = input.incomeRules.filter(
    (rule) =>
      rule.perDayCents > 0 &&
      rule.startDate <= end &&
      (rule.endDate === null || rule.endDate >= start),
  )
  if (rules.length === 0) return null
  return new Set(
    rules.flatMap((rule) =>
      presentialDays({
        periodStart: noon(start),
        periodEnd: noon(end),
        weekdays: rule.weekdays,
        extraDaysOff: rule.extraDaysOff,
        overrides: rule.attendanceOverrides,
      }),
    ),
  )
}

/** Uma fatia contada de um lançamento; `linkedTo` é o gasto original que a devolução abate. */
interface Piece {
  row: BudgetLedgerRow
  cents: number
  linked: { expenseId: string | undefined; tags: readonly string[] } | null
}

/**
 * A mesma conversão do Flex (`toFlexTxs`), com o dono de cada fatia. `toFlexTxs` devolve as partes
 * ligadas na ordem de `refundParts` e a sobra por último.
 */
function countedPieces(input: TransportOverviewInput): Piece[] {
  const categoryIds = transportCategoryIds(input.categories, input.lines)
  return input.rows.flatMap((row) => {
    const parts = refundParts(
      {
        amount: row.amount,
        refundOfId: row.refundOf ? 'direto' : null,
        allocations: row.allocations,
      },
      row.refundOf?.amount,
    )
    return toFlexTxs(row).flatMap((tx, index): Piece[] => {
      const counts =
        tx.kind === 'EXPENSE' &&
        tx.status !== 'PLANNED' &&
        !tx.excludeFromBudget &&
        tx.date >= input.cycle.start &&
        tx.date <= input.cycle.end &&
        tx.categoryId !== null &&
        categoryIds.has(tx.categoryId)
      if (!counts) return []
      const part = parts[index]
      if (!part) return [{ row, cents: tx.amountCents, linked: null }]
      const allocation = row.allocations?.find((item) => item.expenseId === part.expenseId)
      const linked = allocation
        ? { expenseId: allocation.expenseId, tags: allocation.expense.tags ?? [] }
        : { expenseId: row.refundOf?.id, tags: row.refundOf?.tags ?? [] }
      return [{ row, cents: tx.amountCents, linked }]
    })
  })
}

export function computeTransportOverview(input: TransportOverviewInput): TransportOverview {
  const { today, cycle } = input
  const presential = presentialDates(input)
  const pieces = countedPieces(input)

  // Cada lançamento próprio é um item; a parte ligada abate no gasto original (RN-05).
  const items = new Map<string, TransportItem>()
  const addToItem = (row: BudgetLedgerRow, cents: number) => {
    const item = items.get(row.id)
    if (item) {
      item.netCents += cents
      return
    }
    items.set(row.id, {
      id: row.id,
      date: row.date,
      description: row.description ?? '',
      netCents: cents,
      purpose: purposeOf(row.tags ?? []),
      suggested: presential ? (presential.has(row.date) ? 'WORK' : 'PERSONAL') : null,
    })
  }
  for (const { row, cents, linked } of pieces) {
    if (!linked) addToItem(row, cents)
  }

  /**
   * Devolução de gasto que não está neste ciclo. Se o original tem finalidade, ela é herdada, na
   * data da devolução e sem item. Se não tem (ou tem as duas), não há o que marcar nele: a parte
   * vai para o item da própria devolução (somada à sobra, se houver), com as tags dela.
   */
  const orphans: Array<{ date: string; cents: number; purpose: Purpose }> = []
  for (const { row, cents, linked } of pieces) {
    if (!linked) continue
    const original = linked.expenseId === undefined ? undefined : items.get(linked.expenseId)
    if (original) {
      original.netCents += cents
      continue
    }
    const inherited = purposeOf(linked.tags)
    if (inherited) orphans.push({ date: row.date, cents, purpose: inherited })
    else addToItem(row, cents)
  }

  const byPurpose = { workCents: 0, personalCents: 0, unmarkedCents: 0 }
  let workBeforeCents = 0
  const entries = [
    ...[...items.values()].map((item) => ({ ...item, cents: item.netCents })),
    ...orphans,
  ]
  for (const { date, cents, purpose } of entries) {
    if (purpose === 'WORK') {
      byPurpose.workCents += cents
      if (date < today) workBeforeCents += cents
    } else if (purpose === 'PERSONAL') {
      byPurpose.personalCents += cents
    } else {
      byPurpose.unmarkedCents += cents
    }
  }

  const spentCents = pieces.reduce((sum, piece) => sum + piece.cents, 0)
  const spentTodayCents = pieces
    .filter((piece) => piece.row.date === today)
    .reduce((sum, piece) => sum + piece.cents, 0)

  const rootId = transportRootId(input.categories)
  const line = rootId === null ? undefined : input.lines.find((item) => item.categoryId === rootId)
  const limitCents = line && line.cyclePlannedCents > 0 ? line.cyclePlannedCents : null

  let days: TransportDays | null = null
  if (presential) {
    const elapsed = [...presential].filter((date) => date < today).length
    days = {
      total: presential.size,
      elapsed,
      remaining: presential.size - elapsed,
      isTodayPresential: presential.has(today),
    }
  }

  // RN-07: em dia presencial o gasto de hoje não encolhe o valor por dia.
  let baseCents: number | null = null
  if (limitCents !== null) {
    baseCents = limitCents - spentCents + (days?.isTodayPresential ? spentTodayCents : 0)
  }
  const available = baseCents === null ? null : Math.max(0, baseCents)

  const allowancePerDayCents =
    available !== null && days && days.remaining > 0 ? Math.floor(available / days.remaining) : null
  const averageWorkPerDayCents =
    days && days.elapsed > 0 && workBeforeCents > 0
      ? Math.floor(workBeforeCents / days.elapsed)
      : null
  // Média arredondada a zero (poucos centavos em muitos dias) não dá para dividir.
  const daysThatFit =
    available !== null && days && averageWorkPerDayCents
      ? Math.min(days.remaining, Math.floor(available / averageWorkPerDayCents))
      : null

  const listed = [...items.values()]
    .filter((item) => item.netCents !== 0)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))

  return {
    today,
    cycle: {
      start: cycle.start,
      end: cycle.end,
      dayIndex: cycle.dayIndex,
      daysInCycle: cycle.daysInCycle,
    },
    limitCents,
    status: limitCents === null ? null : limitStatus(spentCents, limitCents),
    spentCents,
    spentTodayCents,
    remainingCents: limitCents === null ? null : limitCents - spentCents,
    byPurpose,
    days,
    allowancePerDayCents,
    averageWorkPerDayCents,
    daysThatFit,
    isPartial: listed.some((item) => item.purpose === null && item.date < today),
    pendingCount: listed.filter((item) => item.purpose === null).length,
    items: listed,
  }
}
