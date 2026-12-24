import { describe, expect, it } from 'vitest'
import { getCycleBounds } from './cycle'

const income = (payDay: number) => ({ mode: 'INCOME_CYCLE', payDay }) as const

describe('getCycleBounds', () => {
  it.each([
    ['2026-10-20', 5, '2026-10-05', '2026-11-04'],
    ['2026-10-04', 5, '2026-09-05', '2026-10-04'],
    ['2026-10-05', 5, '2026-10-05', '2026-11-04'],
    ['2026-02-10', 31, '2026-01-31', '2026-02-27'],
    ['2026-02-28', 31, '2026-02-28', '2026-03-30'],
    ['2028-02-29', 30, '2028-02-29', '2028-03-29'],
    ['2027-01-02', 5, '2026-12-05', '2027-01-04'],
    ['2026-12-31', 1, '2026-12-01', '2026-12-31'],
  ])('ciclo de renda: hoje %s, payDay %i', (today, payDay, start, end) => {
    expect(getCycleBounds(today, income(payDay))).toEqual({ start, end })
  })

  it('mês calendário', () => {
    expect(getCycleBounds('2026-02-10', { mode: 'CALENDAR_MONTH' })).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
    })
    expect(getCycleBounds('2026-12-31', { mode: 'CALENDAR_MONTH' })).toEqual({
      start: '2026-12-01',
      end: '2026-12-31',
    })
  })

  it.each([0, 32, 1.5])('payDay inválido (%s)', (payDay) => {
    expect(() => getCycleBounds('2026-10-05', income(payDay))).toThrow(RangeError)
  })
})
