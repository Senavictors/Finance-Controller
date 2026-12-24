/**
 * Sugestão do valor do Flex. Sem histórico informado, é o que cabe na renda depois das
 * obrigações (FC2-F3-03). Com histórico, aplica o ADR-022: `min(média dos 3 últimos ciclos
 * fechados, o que cabe)`; histórico vazio usa 30% da renda, também limitado ao que cabe.
 */
export interface SuggestFlexInput {
  incomeCents: number
  fixedCents: number
  installmentsCents: number
  dasCents: number
  nonMonthlyProvisionCents: number
  cushionCents: number
  minReserveCents: number
  /** Gasto flex dos ciclos FECHADOS, do mais antigo ao mais recente. `[]` = sem histórico. */
  recentFlexSpentCents?: number[]
}

export interface FlexSuggestion {
  flexCents: number
  /** Renda menos obrigações, nunca negativo. */
  capacityCents: number
  obligationsCents: number
  /** Quanto as obrigações passam da renda (0 se cabem). */
  shortfallCents: number
  basis: 'CAPACITY' | 'HISTORY_AVERAGE' | 'INCOME_SHARE'
  cyclesUsed: number
}

const HISTORY_CYCLES = 3
const NO_HISTORY_INCOME_PCT = 30

export function explainFlexSuggestion(input: SuggestFlexInput): FlexSuggestion {
  const obligationsCents =
    input.fixedCents +
    input.installmentsCents +
    input.dasCents +
    input.nonMonthlyProvisionCents +
    input.cushionCents +
    input.minReserveCents
  const capacityCents = Math.max(0, input.incomeCents - obligationsCents)
  const base = {
    capacityCents,
    obligationsCents,
    shortfallCents: Math.max(0, obligationsCents - input.incomeCents),
  }

  const history = input.recentFlexSpentCents
  if (history === undefined) {
    return { ...base, flexCents: capacityCents, basis: 'CAPACITY', cyclesUsed: 0 }
  }
  const recent = history.slice(-HISTORY_CYCLES)
  const reference =
    recent.length > 0
      ? Math.floor(recent.reduce((sum, value) => sum + value, 0) / recent.length)
      : Math.floor((input.incomeCents * NO_HISTORY_INCOME_PCT) / 100)
  return {
    ...base,
    flexCents: Math.max(0, Math.min(reference, capacityCents)),
    basis: recent.length > 0 ? 'HISTORY_AVERAGE' : 'INCOME_SHARE',
    cyclesUsed: recent.length,
  }
}

export function suggestFlex(input: SuggestFlexInput): number {
  return explainFlexSuggestion(input).flexCents
}
