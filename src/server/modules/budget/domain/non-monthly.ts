/** Gastos não mensais (ADR-022): a linha guarda o valor ANUAL e o ciclo provisiona 1/12. */
export function monthlyProvision(annualCents: number): number {
  return Math.ceil(annualCents / 12)
}

/** Provisão do ciclo: soma das provisões por linha (cada linha arredondada para cima). */
export function totalMonthlyProvision(annualValues: readonly number[]): number {
  return annualValues.reduce((sum, annual) => sum + monthlyProvision(annual), 0)
}
