import { describe, expect, it } from 'vitest'
import { fillPercent, markerAmountCents, markerPercent } from './marker-position'

describe('marker-position', () => {
  it('flex de 90.000, 30 dias, dia 10: marcador em 33,3%', () => {
    expect(markerPercent(10, 30)).toBe(33.3)
    expect(markerAmountCents(90_000, 10, 30)).toBe(30_000)
  })

  it('categoria com planejado 30.000: marcador em 10.000 e preenchimento de 50%', () => {
    expect(markerAmountCents(30_000, 10, 30)).toBe(10_000)
    expect(fillPercent(15_000, 30_000)).toBe(50)
  })

  it('limita entre 0 e 100%', () => {
    expect(markerPercent(40, 30)).toBe(100)
    expect(markerAmountCents(30_000, 40, 30)).toBe(30_000)
    expect(fillPercent(40_000, 30_000)).toBe(100)
    expect(fillPercent(-500, 30_000)).toBe(0)
    expect(fillPercent(500, 0)).toBe(0)
  })
})
