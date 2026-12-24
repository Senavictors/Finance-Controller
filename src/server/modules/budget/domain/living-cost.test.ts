import { describe, expect, it } from 'vitest'
import { computeLivingCost } from './living-cost'

const base = {
  fixedCents: 250_000,
  installmentsCents: 80_000,
  dasCents: 8_000,
  nonMonthlyProvisionCents: 15_000,
  avgFlexSpentCents: 120_000,
  daysInCycle: 30,
  reserveSavedCents: 946_000,
}

describe('computeLivingCost', () => {
  it('soma o mês, divide pelos dias e mede a reserva', () => {
    expect(computeLivingCost(base)).toEqual({
      monthlyCents: 473_000,
      perDayCents: 15_766,
      monthsCovered: 2,
    })
  })

  it('custo mensal zero: meses cobertos é null', () => {
    expect(
      computeLivingCost({
        ...base,
        fixedCents: 0,
        installmentsCents: 0,
        dasCents: 0,
        nonMonthlyProvisionCents: 0,
        avgFlexSpentCents: 0,
      }),
    ).toEqual({ monthlyCents: 0, perDayCents: 0, monthsCovered: null })
  })
})
