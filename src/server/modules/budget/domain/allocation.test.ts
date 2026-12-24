import { describe, expect, it } from 'vitest'
import { computeAllocation, type AllocationInput } from './allocation'

const input = (overrides: Partial<AllocationInput> = {}): AllocationInput => ({
  incomeCents: 600_000,
  fixedCents: 250_000,
  installmentsCents: 80_000,
  dasCents: 8_000,
  nonMonthlyProvisionCents: 15_000,
  flexCents: 150_000,
  ...overrides,
})

const pcts = (value: AllocationInput) => computeAllocation(value).segments.map((s) => s.pct)
const sumTenths = (values: number[]) => values.reduce((sum, v) => sum + Math.round(v * 10), 0)

describe('computeAllocation', () => {
  it('caso base: sobra 97.000 e os percentuais somam 100,0', () => {
    const result = computeAllocation(input())
    expect(result).toMatchObject({ reserveCents: 97_000, shortfallCents: 0, overflow: false })
    expect(result.segments.map((s) => s.key)).toEqual([
      'FIXED',
      'INSTALLMENTS',
      'DAS',
      'NON_MONTHLY',
      'FLEX',
      'RESERVE',
    ])
    expect(pcts(input())).toEqual([41.7, 13.3, 1.3, 2.5, 25, 16.2])
    expect(sumTenths(pcts(input()))).toBe(1000)
  })

  it('excesso: reserva negativa, falta 50.000 e percentuais sobre o comprometido', () => {
    const over = input({
      incomeCents: 300_000,
      fixedCents: 200_000,
      installmentsCents: 50_000,
      dasCents: 0,
      nonMonthlyProvisionCents: 0,
      flexCents: 100_000,
    })
    const result = computeAllocation(over)
    expect(result).toMatchObject({ reserveCents: -50_000, shortfallCents: 50_000, overflow: true })
    expect(result.segments.at(-1)).toEqual({ key: 'RESERVE', cents: 0, pct: 0 })
    expect(sumTenths(pcts(over))).toBe(1000)
  })

  it('renda zero não divide por zero', () => {
    const result = computeAllocation(input({ incomeCents: 0 }))
    expect(result.overflow).toBe(true)
    expect(result.segments.every((s) => s.pct === 0)).toBe(true)
    const empty = computeAllocation({
      incomeCents: 0,
      fixedCents: 0,
      installmentsCents: 0,
      dasCents: 0,
      nonMonthlyProvisionCents: 0,
      flexCents: 0,
    })
    expect(empty).toMatchObject({ overflow: false, shortfallCents: 0 })
  })
})
