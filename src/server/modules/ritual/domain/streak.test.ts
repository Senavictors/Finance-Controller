import { describe, expect, it } from 'vitest'

import { shouldCelebrate } from './celebrate'
import { deriveDays } from './derive-days'
import { computeStreak } from './streak'

const today = '2026-10-05'
const full = (...dates: string[]) =>
  dates.map((date) => ({ date: `2026-${date}`, inboxDone: true, loggedDone: true }))

describe('computeStreak', () => {
  it.each([
    ['sem dados', [], 0, 0, 'PENDING'],
    ['cinco seguidos', ['10-01', '10-02', '10-03', '10-04', '10-05'], 5, 0, 'DONE'],
    ['hoje pendente', ['10-01', '10-02', '10-03', '10-04'], 4, 0, 'PENDING'],
    ['folga', ['10-01', '10-02', '10-04', '10-05'], 4, 1, 'DONE'],
    ['duas falhas', ['10-01', '10-04', '10-05'], 2, 0, 'DONE'],
    ['quebra antiga', ['09-20', '09-21', '10-02', '10-03', '10-04', '10-05'], 4, 0, 'DONE'],
  ])('%s', (_name, dates, streak, graceUsed, todayState) => {
    expect(computeStreak(full(...dates), today)).toMatchObject({ streak, graceUsed, todayState })
  })

  it('item pendente desfaz os dias a partir da sua criação', () => {
    const days = deriveDays({
      loggedDates: ['2026-10-03', '2026-10-04'],
      oldestPendingDate: '2026-10-04',
    })
    expect(days.map((day) => day.inboxDone)).toEqual([true, false])
  })
})

describe('shouldCelebrate', () => {
  it('só na transição', () => {
    expect(shouldCelebrate('INBOX_ZERO', 3, 0)).toBe(true)
    expect(shouldCelebrate('INBOX_ZERO', 0, 0)).toBe(false)
    expect(shouldCelebrate('GOAL_REACHED', 99, 100)).toBe(true)
    expect(shouldCelebrate('GOAL_REACHED', 90, 100, true)).toBe(false)
  })
})
