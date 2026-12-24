/** Contrato do parser quick-add (ADR-024, camada 0). Valores em centavos inteiros (ADR-002). */

export type DraftKind = 'EXPENSE' | 'INCOME' | 'TRANSFER'

export type AccountRef = {
  id: string
  name: string
  /** Apelidos configuráveis, ex.: ['nu', 'nubank']. O nome também vale como apelido. */
  aliases: string[]
  type: 'CHECKING' | 'SAVINGS' | 'WALLET' | 'INVESTMENT' | 'CREDIT_CARD' | 'BUSINESS'
}

export type ParseContext = {
  /** 'YYYY-MM-DD' no fuso America/Sao_Paulo, injetado pelo chamador. */
  today: string
  accounts: AccountRef[]
  /** Última conta usada; só entra se o texto não cita conta. */
  defaultAccountId?: string | null
  /** Maior número de parcelas aceito (default 48). */
  maxInstallments?: number
}

export type FieldKey = 'amount' | 'description' | 'account' | 'toAccount'

export type TokenSpan = {
  field: FieldKey | 'installments' | 'date' | 'kind' | 'tag'
  /** Índices (UTF-16) no texto original; `end` é exclusivo. */
  start: number
  end: number
  text: string
}

export type WarningCode =
  | 'AMBIGUOUS_AMOUNT'
  | 'MULTIPLE_AMOUNTS'
  | 'ZERO_AMOUNT'
  | 'AMBIGUOUS_ACCOUNT'
  | 'SAME_ACCOUNT'
  | 'INVALID_DATE'
  | 'DATE_IN_FUTURE'
  | 'INSTALLMENTS_OUT_OF_RANGE'
  | 'FOREIGN_CURRENCY_UNSUPPORTED'
  | 'TEXT_TRUNCATED'

export type DraftWarning = { code: WarningCode; detail?: string; candidates?: string[] }

export type DraftInstallments = {
  count: number
  mode: 'TOTAL' | 'PER_INSTALLMENT'
  perInstallmentCents: number | null
}

export type Draft = {
  rawText: string
  kind: DraftKind
  /** "estorno"/"devolução": kind = INCOME + isRefund. */
  isRefund: boolean
  /** Total da compra (nunca por parcela). */
  amountCents: number | null
  installments: DraftInstallments | null
  /** Texto livre restante, com a grafia original. */
  description: string
  account: { id: string; source: 'TEXT' | 'DEFAULT' } | null
  /** Só em TRANSFER. */
  toAccount: { id: string } | null
  date: string
  dateSource: 'TEXT' | 'DEFAULT'
  /** Minúsculas, sem '#'. */
  tags: string[]
  /** 0..1, 2 casas. */
  confidence: number
  missing: FieldKey[]
  warnings: DraftWarning[]
  needsFallback: boolean
  spans: TokenSpan[]
}
