import { describe, expect, it } from 'vitest'
import { daysOverdue, isOutstanding, selectOutstanding } from './outstanding'

const today = '2026-10-05'

describe('atrasados', () => {
  it('4 dias com tolerância 3 é atrasado; 2 dias ainda não; futuro nunca', () => {
    expect(daysOverdue('2026-10-01', today)).toBe(4)
    expect(isOutstanding('2026-10-01', today, 3)).toBe(true)
    expect(isOutstanding('2026-10-02', today)).toBe(false)
    expect(isOutstanding('2026-10-03', today)).toBe(false)
    expect(isOutstanding('2026-11-01', today, 0)).toBe(false)
    expect(isOutstanding(today, today, 0)).toBe(false)
  })

  it('devolve do mais antigo, respeitando a tolerância de cada item', () => {
    const items = [
      { id: 'b', date: '2026-10-01' },
      { id: 'a', date: '2026-09-01', dayTolerance: null },
      { id: 'c', date: '2026-09-28', dayTolerance: 10 },
      { id: 'd', date: '2026-10-01' },
    ]
    expect(selectOutstanding(items, today).map((i) => [i.id, i.daysOverdue])).toEqual([
      ['a', 34],
      ['b', 4],
      ['d', 4],
    ])
  })
})
