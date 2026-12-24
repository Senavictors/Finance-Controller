import { describe, expect, it } from 'vitest'
import { monthlyProvision, totalMonthlyProvision } from './non-monthly'
import { explainFlexSuggestion, suggestFlex } from './suggest-flex'

const base = {
  incomeCents: 600_000,
  fixedCents: 250_000,
  installmentsCents: 80_000,
  dasCents: 8_000,
  nonMonthlyProvisionCents: 15_000,
  cushionCents: 20_000,
  minReserveCents: 30_000,
}

describe('suggestFlex', () => {
  it('sem histórico informado: o que cabe na renda', () => {
    expect(suggestFlex(base)).toBe(197_000)
    expect(explainFlexSuggestion(base)).toMatchObject({
      basis: 'CAPACITY',
      obligationsCents: 403_000,
      shortfallCents: 0,
    })
  })

  it('obrigações maiores que a renda: zero, nunca negativo, e informa o que falta', () => {
    const input = { ...base, incomeCents: 300_000 }
    expect(suggestFlex(input)).toBe(0)
    expect(explainFlexSuggestion(input).shortfallCents).toBe(103_000)
    expect(suggestFlex({ ...input, recentFlexSpentCents: [50_000] })).toBe(0)
  })

  it.each([
    ['0 ciclos: 30% da renda', [], 180_000, 'INCOME_SHARE', 0],
    ['1 ciclo', [90_000], 90_000, 'HISTORY_AVERAGE', 1],
    ['2 ciclos', [90_000, 100_001], 95_000, 'HISTORY_AVERAGE', 2],
    [
      '3+ ciclos: só os 3 últimos',
      [999_999, 60_000, 90_000, 120_000],
      90_000,
      'HISTORY_AVERAGE',
      3,
    ],
    ['média acima do que cabe', [400_000], 197_000, 'HISTORY_AVERAGE', 1],
  ])('ADR-022, %s', (_label, history, flexCents, basis, cyclesUsed) => {
    expect(explainFlexSuggestion({ ...base, recentFlexSpentCents: history })).toMatchObject({
      flexCents,
      basis,
      cyclesUsed,
    })
  })

  it('média negativa (só estornos) vira zero', () => {
    expect(suggestFlex({ ...base, recentFlexSpentCents: [-5_000] })).toBe(0)
  })
})

describe('provisão de não mensais', () => {
  it('é 1/12 arredondado para cima', () => {
    expect(monthlyProvision(120_000)).toBe(10_000)
    expect(monthlyProvision(100_001)).toBe(8_334)
    expect(monthlyProvision(0)).toBe(0)
    expect(totalMonthlyProvision([120_000, 100_001])).toBe(18_334)
  })
})
