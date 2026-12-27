import { buildInsights, median } from './insights'
import { merchantKey, merchantName } from './merchant'
import { refundRole, refundSummary } from './refund'
import { abatementEntries, isCardPaymentCredit, isRefund, REFUND_TAG } from './shared'
import type {
  CategorySlice,
  FinancialReport,
  MerchantTotal,
  MonthPoint,
  NamedTotal,
  ReportTxn,
  TxnLine,
} from './types'

export { REFUND_TAG }

const UNCATEGORIZED = { key: 'sem-categoria', name: 'Sem categoria' }
const METHOD_LABELS: Record<string, string> = { credito: 'Crédito', debito: 'Débito', pix: 'Pix' }
const NATURE_LABELS: Record<string, string> = {
  MUST: 'Obrigatório',
  NEED: 'Necessário',
  WANT: 'Desejo',
  NONE: 'Sem classificação',
}
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
const SMALL_TICKET_CENTS = 5000
const SMALL_MIN_COUNT = 10

export interface AnalyzeOptions {
  /** Primeiro e último dia do período, `AAAA-MM-DD`. */
  from: string
  to: string
  topMerchants?: number
  biggest?: number
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10)
const monthOf = (date: Date) => date.toISOString().slice(0, 7)

/** Meses `AAAA-MM` entre duas datas, inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  let year = Number(from.slice(0, 4))
  let month = Number(from.slice(5, 7))
  const end = to.slice(0, 7)
  for (let guard = 0; guard < 600; guard += 1) {
    const key = `${year}-${String(month).padStart(2, '0')}`
    if (key > end) break
    months.push(key)
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
  return months
}

/**
 * Quanto o lançamento pesa no gasto (positivo) ou abate dele (negativo, estorno); 0 se não é
 * gasto. Transferências, pagamentos de fatura e ajustes de saldo ficam de fora.
 */
export function expenseOf(txn: ReportTxn): number {
  if (txn.excludeFromBudget) return 0
  if (txn.kind === 'EXPENSE' || txn.kind === 'FEE' || txn.kind === 'INTEREST') return -txn.amount
  if (isRefund(txn)) return -txn.amount
  return 0
}

export function incomeOf(txn: ReportTxn): number {
  if (txn.excludeFromBudget || txn.kind !== 'INCOME') return 0
  if (isRefund(txn) || isCardPaymentCredit(txn)) return 0
  return txn.amount
}

export function toTxnLine(txn: ReportTxn): TxnLine {
  return {
    id: txn.id,
    date: dayOf(txn.date),
    description: txn.description,
    amount: txn.amount,
    role: refundRole(txn),
    refund: isRefund(txn),
    income: txn.kind === 'INCOME' && !isRefund(txn) && !isCardPaymentCredit(txn),
    refundStatus: refundSummary(txn.amount, txn.refunds ?? []),
    ...(txn.missingCents ? { missingCents: txn.missingCents } : {}),
    category: txn.category?.name ?? null,
    colorKey: txn.rootCategory?.colorKey ?? txn.category?.colorKey ?? null,
    icon: txn.category?.icon ?? txn.rootCategory?.icon ?? null,
    account: txn.account.name,
    status: txn.status,
  }
}

function named(
  map: Map<string, { name: string; total: number; count: number }>,
  whole: number,
): NamedTotal[] {
  return [...map.entries()]
    .map(([key, value]) => ({
      key,
      name: value.name,
      total: value.total,
      count: value.count,
      share: whole > 0 ? value.total / whole : 0,
    }))
    .sort((a, b) => b.total - a.total)
}

function bump(
  map: Map<string, { name: string; total: number; count: number }>,
  key: string,
  name: string,
  amount: number,
  counts = true,
) {
  const current = map.get(key) ?? { name, total: 0, count: 0 }
  current.total += amount
  if (counts) current.count += 1
  map.set(key, current)
}

/**
 * Monta o relatório do período. Entram na conta os lançamentos efetivados e os pendentes;
 * previstos (`PLANNED`) aparecem só em `upcoming`.
 */
export function analyze(txns: readonly ReportTxn[], opts: AnalyzeOptions): FinancialReport {
  const months = monthsBetween(opts.from, opts.to)
  const monthIndex = new Map(months.map((month, index) => [month, index]))
  const inPeriod = txns.filter((txn) => {
    const day = dayOf(txn.date)
    return day >= opts.from && day <= opts.to
  })
  const realized = inPeriod.filter((txn) => txn.status !== 'PLANNED')

  const byMonth: MonthPoint[] = months.map((month) => ({
    month,
    income: 0,
    expense: 0,
    net: 0,
    count: 0,
  }))
  const categories = new Map<string, CategorySlice & { childMap: Map<string, NamedTotal> }>()
  const incomeSources = new Map<string, { name: string; total: number; count: number }>()
  const accounts = new Map<string, { name: string; total: number; count: number }>()
  const methods = new Map<string, { name: string; total: number; count: number }>()
  const natures = new Map<string, { name: string; total: number; count: number }>()
  const weekdays = new Map<string, { name: string; total: number; count: number }>()
  const merchants = new Map<
    string,
    { name: string; total: number; count: number; cat: string | null }
  >()

  let income = 0
  let expense = 0
  let refunds = 0
  let count = 0

  // As partes de um reembolso somam separadas, mas o lançamento conta uma vez.
  const seen = new Set<string>()
  const firstTime = (key: string) => !seen.has(key) && Boolean(seen.add(key))

  for (const txn of realized.flatMap(abatementEntries)) {
    const point = byMonth[monthIndex.get(monthOf(txn.date)) ?? -1]
    const earned = incomeOf(txn)
    const spent = expenseOf(txn)
    if (earned === 0 && spent === 0) continue
    const counts = firstTime(txn.id)
    if (counts) {
      count += 1
      if (point) point.count += 1
    }

    if (earned !== 0) {
      income += earned
      if (point) point.income += earned
      const source = txn.category ?? null
      bump(
        incomeSources,
        source?.key ?? UNCATEGORIZED.key,
        source?.name ?? UNCATEGORIZED.name,
        earned,
      )
      continue
    }

    expense += spent
    if (spent < 0) refunds += -spent
    if (point) point.expense += spent

    const root = txn.rootCategory ?? txn.category
    const rootKey = root?.key ?? UNCATEGORIZED.key
    let slice = categories.get(rootKey)
    if (!slice) {
      slice = {
        id: root?.id ?? null,
        key: rootKey,
        name: root?.name ?? UNCATEGORIZED.name,
        icon: root?.icon ?? null,
        colorKey: root?.colorKey ?? null,
        nature: root?.nature ?? null,
        total: 0,
        share: 0,
        count: 0,
        monthly: months.map(() => 0),
        children: [],
        childMap: new Map(),
      }
      categories.set(rootKey, slice)
    }
    slice.total += spent
    if (firstTime(`${rootKey}|${txn.id}`)) slice.count += 1
    const index = monthIndex.get(monthOf(txn.date))
    if (index !== undefined) slice.monthly[index]! += spent
    if (txn.category && root && txn.category.id !== root.id) {
      const child = slice.childMap.get(txn.category.key) ?? {
        key: txn.category.key,
        name: txn.category.name,
        total: 0,
        count: 0,
        share: 0,
      }
      child.total += spent
      if (firstTime(`${txn.category.key}>${txn.id}`)) child.count += 1
      slice.childMap.set(txn.category.key, child)
    }

    bump(accounts, txn.account.id, txn.account.name, spent, counts)
    const method = txn.tags.find((tag) => tag in METHOD_LABELS) ?? 'outros'
    bump(methods, method, METHOD_LABELS[method] ?? 'Outros', spent, counts)
    const nature = txn.category?.nature ?? root?.nature ?? 'NONE'
    bump(natures, nature, NATURE_LABELS[nature]!, spent, firstTime(`${nature}~${txn.id}`))
    const weekday = txn.date.getUTCDay()
    bump(weekdays, String(weekday), WEEKDAYS[weekday]!, spent, counts)

    const key = merchantKey(txn.description)
    const merchant = merchants.get(key) ?? {
      name: merchantName(txn.description),
      total: 0,
      count: 0,
      cat: root?.name ?? null,
    }
    merchant.total += spent
    if (counts) merchant.count += 1
    merchants.set(key, merchant)
  }

  for (const point of byMonth) point.net = point.income - point.expense

  const byCategory: CategorySlice[] = [...categories.values()]
    .map(({ childMap, ...slice }) => ({
      ...slice,
      share: expense > 0 ? slice.total / expense : 0,
      children: [...childMap.values()]
        .map(({ key, name, total, count: n }) => ({ key, name, total, count: n }))
        .sort((a, b) => b.total - a.total),
    }))
    .sort((a, b) => b.total - a.total)

  const merchantList: MerchantTotal[] = [...merchants.values()].map((merchant) => ({
    name: merchant.name,
    total: merchant.total,
    count: merchant.count,
    average: merchant.count > 0 ? Math.round(merchant.total / merchant.count) : 0,
    category: merchant.cat,
  }))

  const activeMonths = Math.max(1, byMonth.filter((point) => point.count > 0).length)
  const base: Omit<FinancialReport, 'insights'> = {
    period: { from: opts.from, to: opts.to },
    months,
    totals: {
      income,
      expense,
      net: income - expense,
      savingsRate: income > 0 ? (income - expense) / income : null,
      count,
      averageMonthlyExpense: Math.round(expense / activeMonths),
      averageMonthlyIncome: Math.round(income / activeMonths),
      typicalMonthlyExpense: median(
        byMonth.filter((point) => point.count > 0).map((point) => point.expense),
      ),
      refunds,
    },
    byMonth,
    byCategory,
    incomeBySource: named(incomeSources, income),
    byAccount: named(accounts, expense),
    byMethod: named(methods, expense),
    byNature: named(natures, expense),
    byWeekday: named(weekdays, expense).sort((a, b) => Number(a.key) - Number(b.key)),
    topMerchants: [...merchantList]
      .sort((a, b) => b.total - a.total)
      .slice(0, opts.topMerchants ?? 12),
    frequentSmall: merchantList
      .filter(
        (merchant) =>
          merchant.count >= SMALL_MIN_COUNT &&
          merchant.average > 0 &&
          merchant.average <= SMALL_TICKET_CENTS,
      )
      .sort((a, b) => b.total - a.total)
      .slice(0, 10),
    biggest: realized
      .filter((txn) => expenseOf(txn) > 0)
      .sort((a, b) => expenseOf(b) - expenseOf(a))
      .slice(0, opts.biggest ?? 10)
      .map(toTxnLine),
    upcoming: inPeriod
      .filter((txn) => txn.status === 'PLANNED' || txn.status === 'PENDING')
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map(toTxnLine),
  }
  return { ...base, insights: buildInsights(base) }
}
