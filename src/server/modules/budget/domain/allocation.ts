/**
 * Alocação da renda do ciclo (FC2-F3-05, RN-05): para onde vai a renda entre fixas, parcelas de
 * dívida, DAS, provisão de não mensais, Flex e o que sobra. Puro; centavos inteiros.
 */

export type AllocationInput = {
  incomeCents: number
  /** Contas e assinaturas (séries `BILL`/`SUBSCRIPTION`). */
  fixedCents: number
  /** Parcelas de dívida (empréstimos) do ciclo. */
  installmentsCents: number
  dasCents: number
  nonMonthlyProvisionCents: number
  flexCents: number
}

export type AllocationKey = 'FIXED' | 'INSTALLMENTS' | 'DAS' | 'NON_MONTHLY' | 'FLEX' | 'RESERVE'

export type AllocationResult = {
  segments: { key: AllocationKey; cents: number; pct: number }[]
  /** Renda menos o comprometido (negativo = excesso). */
  reserveCents: number
  /** Quanto falta "para sair do vermelho". */
  shortfallCents: number
  overflow: boolean
}

/** Percentuais com 1 casa que somam exatamente 100,0 (maiores restos). `base` = Σ `values`. */
function percentagesOf(values: readonly number[], base: number): number[] {
  const tenths = values.map((value) => Math.floor((value * 1000) / base))
  const missing = 1000 - tenths.reduce((sum, value) => sum + value, 0)
  values
    .map((value, index) => ({ index, rest: (value * 1000) % base }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index)
    .slice(0, missing)
    .forEach(({ index }) => {
      tenths[index] += 1
    })
  return tenths.map((value) => value / 10)
}

/**
 * Sem excesso, o percentual é relativo à renda; com excesso, à soma dos comprometidos (o segmento
 * `RESERVE` fica zerado). Renda zero: todos os percentuais são 0.
 */
export function computeAllocation(input: AllocationInput): AllocationResult {
  const committed: [AllocationKey, number][] = [
    ['FIXED', input.fixedCents],
    ['INSTALLMENTS', input.installmentsCents],
    ['DAS', input.dasCents],
    ['NON_MONTHLY', input.nonMonthlyProvisionCents],
    ['FLEX', input.flexCents],
  ]
  const total = committed.reduce((sum, [, cents]) => sum + cents, 0)
  const reserveCents = input.incomeCents - total
  const overflow = reserveCents < 0
  const all: [AllocationKey, number][] = [...committed, ['RESERVE', Math.max(0, reserveCents)]]
  const base = overflow ? total : input.incomeCents
  const pct =
    input.incomeCents > 0
      ? percentagesOf(
          all.map(([, cents]) => cents),
          base,
        )
      : all.map(() => 0)

  return {
    segments: all.map(([key, cents], index) => ({ key, cents, pct: pct[index] })),
    reserveCents,
    shortfallCents: Math.max(0, -reserveCents),
    overflow,
  }
}
