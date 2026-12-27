/** API pública do módulo `reports` (domínio puro; a instância Prisma vem de `./service`). */
export {
  analyze,
  expenseOf,
  incomeOf,
  monthsBetween,
  toTxnLine,
  REFUND_TAG,
} from './domain/analyze'
export {
  PIX_TAG,
  REFUNDABLE_EXPENSE_KINDS,
  isCardPaymentCredit,
  isRefund,
  refundRole,
  refundSummary,
  type RefundRole,
  type RefundSituation,
} from './domain/refund'
export { buildInsights, monthName } from './domain/insights'
export { merchantKey, merchantName } from './domain/merchant'
export type {
  CategorySlice,
  FinancialReport,
  Insight,
  InsightTone,
  MerchantTotal,
  MonthPoint,
  NamedTotal,
  ReportCategoryRef,
  ReportTxn,
  TxnLine,
} from './domain/types'
