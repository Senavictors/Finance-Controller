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
  hasRefundLink,
  isCardPaymentCredit,
  isRefund,
  linkedCents,
  missingCents,
  pixOrigin,
  type PixOrigin,
  refundParts,
  splitRefund,
  type RefundPart,
  refundRole,
  refundSummary,
  type RefundRole,
  type RefundSituation,
} from './domain/refund'
export { abatementEntries } from './domain/shared'
export { buildInsights, monthName } from './domain/insights'
export { merchantKey, merchantName } from './domain/merchant'
export type {
  CategorySlice,
  FinancialReport,
  Insight,
  InsightTone,
  LinkedPart,
  MerchantTotal,
  MonthPoint,
  NamedTotal,
  ReportCategoryRef,
  ReportTxn,
  TxnLine,
} from './domain/types'
