/**
 * Juros e encargos pagos. Duas fontes que não se sobrepõem: lançamentos (`INTEREST`, `FEE` e
 * categorias de custo financeiro) e os juros embutidos nas parcelas de dívida já pagas (a parcela
 * entra no ledger como despesa cheia; multa e mora viram lançamentos próprios).
 */
import { monthsBetween } from './analyze'
import { classifyCharge } from './charge-description'
import { abatementEntries, deltaPct, isRefund, isSettled, isWithin, shareOf } from './shared'
import type { ReportTxn } from './types'

export type InterestOrigin = 'loan' | 'card' | 'account' | 'iof' | 'fees' | 'penalties'

export const INTEREST_ORIGIN_NAMES: Record<InterestOrigin, string> = {
  loan: 'Juros de empréstimos',
  card: 'Juros do cartão',
  account: 'Cheque especial e mora',
  iof: 'IOF',
  fees: 'Tarifas e anuidade',
  penalties: 'Multas e atrasos',
}

const ORIGIN_BY_CATEGORY: Record<string, InterestOrigin> = {
  iof: 'iof',
  'tarifas-bancarias': 'fees',
  'anuidade-cartao': 'fees',
  'multas-atrasos': 'penalties',
}
const INTEREST_CATEGORY = 'juros-encargos'

export interface PaidInstallmentInterest {
  paidAt: Date
  interestCents: number
}

export interface InterestReport {
  total: number
  previousTotal: number
  deltaPct: number | null
  byMonth: Array<{ month: string; total: number }>
  byOrigin: Array<{ key: InterestOrigin; name: string; total: number; share: number }>
}

function originOf(txn: ReportTxn): InterestOrigin | null {
  const key = txn.category?.key
  // A devolução ligada conta como o gasto que ela desfaz.
  const kind = txn.expenseKind ?? txn.kind
  const isCharge = kind === 'INTEREST' || kind === 'FEE'
  const byCategory = key ? ORIGIN_BY_CATEGORY[key] : undefined
  const inScope = isCharge || byCategory !== undefined || key === INTEREST_CATEGORY
  if (!(isCharge || txn.kind === 'EXPENSE' || isRefund(txn))) return null
  // Sem categoria de custo, a descrição decide: encargo importado costuma cair em "Outros".
  const described = inScope ? null : classifyCharge(txn.description)
  if (!inScope && !described) return null
  if (byCategory) return byCategory
  if (described && described !== 'interest') return described
  if (kind === 'FEE') return 'fees'
  return txn.account.type === 'CREDIT_CARD' ? 'card' : 'account'
}

/** Cobrança lançada na fatura conta antes de a fatura ser paga (fica `PENDING` no cartão). */
const isCharged = (txn: ReportTxn) =>
  isSettled(txn) || (txn.account.type === 'CREDIT_CARD' && txn.status === 'PENDING')

export function buildInterestReport(
  txns: readonly ReportTxn[],
  installments: readonly PaidInstallmentInterest[],
  period: { from: string; to: string },
  previousPeriod: { from: string; to: string },
): InterestReport {
  const entries: Array<{ date: Date; origin: InterestOrigin; cents: number }> = []
  for (const txn of txns.flatMap(abatementEntries)) {
    const origin = isCharged(txn) ? originOf(txn) : null
    if (origin) entries.push({ date: txn.date, origin, cents: -txn.amount })
  }
  for (const item of installments) {
    if (item.interestCents > 0) {
      entries.push({ date: item.paidAt, origin: 'loan', cents: item.interestCents })
    }
  }

  const months = new Map(monthsBetween(period.from, period.to).map((month) => [month, 0]))
  const origins = new Map<InterestOrigin, number>()
  let total = 0
  let previousTotal = 0
  for (const { date, origin, cents } of entries) {
    if (isWithin(date, previousPeriod)) previousTotal += cents
    if (!isWithin(date, period)) continue
    total += cents
    const month = date.toISOString().slice(0, 7)
    months.set(month, (months.get(month) ?? 0) + cents)
    origins.set(origin, (origins.get(origin) ?? 0) + cents)
  }

  const values = [...origins.values()]
  return {
    total,
    previousTotal,
    deltaPct: deltaPct(total, previousTotal),
    byMonth: [...months].map(([month, value]) => ({ month, total: value })),
    byOrigin: [...origins]
      .filter(([, value]) => value !== 0)
      .map(([key, value]) => ({
        key,
        name: INTEREST_ORIGIN_NAMES[key],
        total: value,
        share: shareOf(value, values),
      }))
      .sort((a, b) => b.total - a.total),
  }
}
