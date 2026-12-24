/** "Quanto custa a sua vida" (FC2-F3-05): custo mensal, por dia e meses cobertos. Puro. */

export type LivingCostInput = {
  fixedCents: number
  installmentsCents: number
  dasCents: number
  nonMonthlyProvisionCents: number
  /** Média dos últimos 3 ciclos fechados (ou o ciclo atual projetado se houver menos). */
  avgFlexSpentCents: number
  daysInCycle: number
  /** Soma do poupado nas metas `RESERVE`. */
  reserveSavedCents: number
}

export type LivingCostResult = {
  monthlyCents: number
  perDayCents: number
  /** `null` quando o custo mensal é zero. */
  monthsCovered: number | null
}

export function computeLivingCost(input: LivingCostInput): LivingCostResult {
  const monthlyCents =
    input.fixedCents +
    input.installmentsCents +
    input.dasCents +
    input.nonMonthlyProvisionCents +
    input.avgFlexSpentCents
  return {
    monthlyCents,
    perDayCents: input.daysInCycle > 0 ? Math.floor(monthlyCents / input.daysInCycle) : 0,
    monthsCovered: monthlyCents > 0 ? input.reserveSavedCents / monthlyCents : null,
  }
}
