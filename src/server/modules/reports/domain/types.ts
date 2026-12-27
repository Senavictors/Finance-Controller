/**
 * Tipos do módulo de relatórios (ADR-033). Domínio puro: recebe lançamentos já lidos e devolve
 * números prontos para tela e para as tools. Dinheiro em centavos inteiros.
 */

import type { RefundPart, RefundRole, RefundSituation } from './refund'

export type ReportNature = 'MUST' | 'NEED' | 'WANT'

export interface ReportCategoryRef {
  id: string
  key: string
  name: string
  icon: string | null
  colorKey: string | null
  nature: ReportNature | null
}

/** Lançamento como o relatório enxerga (espelho enxuto de `Transaction`). */
export interface ReportTxn {
  id: string
  /** Dia de calendário, meio-dia UTC. */
  date: Date
  /** Centavos assinados: positivo entra, negativo sai. */
  amount: number
  kind: 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'CARD_PAYMENT' | 'FEE' | 'INTEREST' | 'ADJUSTMENT'
  status: 'PLANNED' | 'PENDING' | 'CLEARED' | 'RECONCILED'
  description: string
  tags: string[]
  excludeFromBudget: boolean
  account: { id: string; name: string; type: string }
  /** Categoria do lançamento e a raiz dela (a própria, se já for raiz). */
  category: ReportCategoryRef | null
  rootCategory: ReportCategoryRef | null
  occurrenceKey?: string | null
  /** Gasto que este estorno desfaz. */
  refundOfId?: string | null
  /** O gasto ligado; no reembolso dividido, o mais antigo. */
  refundOf?: LinkedExpense | null
  /** Partes gravadas do reembolso dividido (ver `refundParts`). */
  allocations?: RefundPart[]
  /** Gastos ligados a este estorno ou reembolso, com o valor de cada parte. */
  parts?: LinkedPart[]
  /** Só no reembolso efetivado ou pendente: quanto falta ligar. */
  missingCents?: number
  /**
   * Como o lançamento se divide nos totais, quando uma linha não basta: cada parte na categoria do
   * gasto dela, mais a sobra. Some por `abatementEntries`, nunca as duas coisas.
   */
  shares?: RefundShare[]
  /** Preenchido pelas partes (`shares`): tipo do gasto que esta linha abate. */
  expenseKind?: ReportTxn['kind']
  /** Estornos e reembolsos ligados a este gasto, de qualquer período; `amount` é o da parte. */
  refunds?: LinkedRefundLine[]
}

export interface RefundShare {
  amount: number
  /** Tipo do gasto ligado; ausente na sobra. */
  expenseKind?: ReportTxn['kind']
  category: ReportCategoryRef | null
  rootCategory: ReportCategoryRef | null
  excludeFromBudget: boolean
}

export interface LinkedPart {
  amountCents: number
  expense: LinkedExpense & { accountName: string }
}

export interface LinkedExpense {
  id: string
  date: Date
  amount: number
  description: string
}

export interface LinkedRefundLine extends LinkedExpense {
  role: RefundRole
}

export interface MonthPoint {
  /** `AAAA-MM`. */
  month: string
  income: number
  expense: number
  net: number
  count: number
}

export interface CategorySlice {
  id: string | null
  key: string
  name: string
  icon: string | null
  colorKey: string | null
  nature: ReportNature | null
  total: number
  /** Fatia do gasto total, 0 a 1. */
  share: number
  count: number
  /** Gasto por mês, na mesma ordem de `months`. */
  monthly: number[]
  children: Array<{ key: string; name: string; total: number; count: number }>
}

export interface NamedTotal {
  key: string
  name: string
  total: number
  count: number
  share: number
}

export interface MerchantTotal {
  name: string
  total: number
  count: number
  average: number
  category: string | null
}

export interface TxnLine {
  id: string
  date: string
  description: string
  amount: number
  /** `estorno` ou `reembolso`; ausente nos demais. */
  role?: RefundRole | null
  /** Abate gasto (regra `isRefund`): nunca é renda. */
  refund?: boolean
  /** É renda. */
  income?: boolean
  /** Só no reembolso com sobra: quanto falta ligar a gastos. */
  missingCents?: number
  /** Só no gasto com estorno ou reembolso vinculado. */
  refundStatus?: {
    situation: RefundSituation
    returnedCents: number
    remainingCents: number
  } | null
  category: string | null
  colorKey: string | null
  icon: string | null
  account: string
  status: ReportTxn['status']
}

export type InsightTone = 'critical' | 'warning' | 'info' | 'positive'

export interface Insight {
  id: string
  tone: InsightTone
  title: string
  detail: string
  /** O que fazer a respeito, em uma frase. */
  action: string | null
  /** Valor em centavos que dá a dimensão do achado. */
  amount: number | null
}

export interface FinancialReport {
  period: { from: string; to: string }
  months: string[]
  totals: {
    income: number
    expense: number
    net: number
    /** Fração da renda que sobrou (negativa quando gastou mais do que entrou); null sem renda. */
    savingsRate: number | null
    count: number
    averageMonthlyExpense: number
    averageMonthlyIncome: number
    /** Mediana do gasto dos meses com movimento: o "mês típico". */
    typicalMonthlyExpense: number
    /** Estornos abatidos do gasto. */
    refunds: number
  }
  byMonth: MonthPoint[]
  byCategory: CategorySlice[]
  incomeBySource: NamedTotal[]
  byAccount: NamedTotal[]
  byMethod: NamedTotal[]
  byNature: NamedTotal[]
  byWeekday: NamedTotal[]
  topMerchants: MerchantTotal[]
  frequentSmall: MerchantTotal[]
  biggest: TxnLine[]
  /** Ainda não efetivados (pendentes e previstos), do mais próximo ao mais distante. */
  upcoming: TxnLine[]
  insights: Insight[]
}
