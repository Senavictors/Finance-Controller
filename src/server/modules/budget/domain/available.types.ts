/** Contratos da engine Disponível (FC2-F3-02; ADR-021, spec §5.1). Centavos inteiros. */

export type DateStr = string // 'YYYY-MM-DD'

export type CashAccount = {
  id: string
  /** Saldo CLEARED (+ PENDING) do ledger; pode ser negativo. */
  balanceCents: number
  /** Limite total do cheque especial (0 se não tem). */
  overdraftLimitCents: number
}

export type DueItem = {
  id: string
  source: 'PLANNED_TX' | 'STATEMENT' | 'LOAN_INSTALLMENT' | 'TAX'
  kind: 'INFLOW' | 'OUTFLOW'
  /** Vencimento. */
  date: DateStr
  /** Positivo. */
  amountCents: number
  label: string
  /** `date < today`. */
  isOverdue: boolean
}

export type AvailableInput = {
  today: DateStr
  /** De `resolveCycle()`. */
  cycle: { start: DateStr; end: DateStr }
  /** Próxima renda pendente (PLANNED INCOME), pode estar vencida. */
  nextIncomeDate: DateStr | null
  accounts: CashAccount[]
  /** Tudo que está previsto/pendente (já deduplicado). */
  items: DueItem[]
  /** Orçamento flex do ciclo (F3-03). */
  flexCents: number
  /** Gasto flex por data de compra. */
  spentFlexCents: number
  /** Colchão. */
  cushionCents: number
}

export type SqueezeResult = {
  incomeDate: DateStr
  /** `devidoAntes`. */
  dueBeforeCents: number
  /** `disponivelAgora`. */
  availableNowCents: number
  /** `falta`. */
  shortfallCents: number
  /** "O que vence antes", ordenado por data. */
  dueBefore: DueItem[]
}

export type CashSeriesPoint = { date: DateStr; balanceCents: number; events: DueItem[] }

export type AvailableResult = {
  mode: 'NORMAL' | 'APERTO'
  state: 'calm' | 'tense' | 'hot'
  cycle: {
    start: DateStr
    end: DateStr
    dayIndex: number
    daysInCycle: number
    daysRemaining: number
  }
  cashEndOfCycleCents: number
  /** Composição que soma exatamente `cashEndOfCycleCents`. */
  cashBreakdown: {
    /** Σ saldo(contas). */
    balanceCents: number
    /** Entradas previstas até o fim do ciclo. */
    inflowsCents: number
    /** Faturas que vencem no ciclo. */
    statementsCents: number
    /** PLANNED_TX de saída (fixas, assinaturas). */
    fixedCents: number
    /** Parcelas de empréstimo. */
    installmentsCents: number
    /** DAS e impostos. */
    taxCents: number
  }
  /** Livre (pode ser negativo). */
  freeCents: number
  /** `trunc(livre / daysRemaining)`. */
  perDayCents: number
  limitedBy: 'flex' | 'caixa'
  /** Ritmo; `null` se flex == 0. Sem arredondamento. */
  pace: number | null
  /** `null` sem renda pendente. Pode existir em modo NORMAL (falta 0). */
  squeeze: null | SqueezeResult
  cashSeries: CashSeriesPoint[]
  /** `- Σ overdraft` (faixa do limite no gráfico). */
  floorCents: number
  minBalanceCents: number
  firstBelowFloorDate: DateStr | null
  /** `usedCents = max(0, -saldo)`, sem clamp: excedente é `usedCents > limitCents`. */
  overdraftUse: { accountId: string; usedCents: number; limitCents: number }[]
}
