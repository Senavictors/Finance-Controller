/**
 * Fluxo de caixa, categorias, natureza e juros pagos ligados ao Prisma real. A tela Mais >
 * Relatórios e as tools do conector consomem as mesmas funções (ADR-025).
 */
import { buildCategoryBreakdown } from './domain/by-category'
import { buildCashflow } from './domain/cashflow'
import { buildInterestReport } from './domain/interest-paid'
import { buildNatureSplit } from './domain/nature-split'
import type { DayRange } from './domain/period-options'
import { listPaidInstallmentInterest } from './infra/paid-installment-interest'
import { listReportTxns } from './service'

export async function getStatements(userId: string, period: DayRange, previous: DayRange) {
  const [txns, installments] = await Promise.all([
    listReportTxns(userId, { from: previous.from, to: period.to }),
    listPaidInstallmentInterest(userId),
  ])
  return {
    cashflow: buildCashflow(txns, period),
    categories: buildCategoryBreakdown(txns, period, previous),
    nature: buildNatureSplit(txns, period),
    interest: buildInterestReport(txns, installments, period, previous),
  }
}
