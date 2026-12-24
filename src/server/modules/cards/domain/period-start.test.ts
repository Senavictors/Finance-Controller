import { describe, expect, it } from 'vitest'
import { utcNoon } from './calendar'
import { firstFreePeriodStart } from './period-start'

const taken = (...dates: Date[]) => new Set(dates.map((date) => date.getTime()))

describe('firstFreePeriodStart', () => {
  it('início livre fica como está', () => {
    const start = utcNoon(2026, 8, 11)
    expect(firstFreePeriodStart(start, taken(utcNoon(2026, 9, 11)))).toEqual(start)
    expect(firstFreePeriodStart(start, new Set())).toEqual(start)
  })

  it('ocupado avança um dia até liberar', () => {
    const start = utcNoon(2026, 8, 11)
    expect(firstFreePeriodStart(start, taken(start))).toEqual(utcNoon(2026, 8, 12))
    expect(firstFreePeriodStart(start, taken(start, utcNoon(2026, 8, 12)))).toEqual(
      utcNoon(2026, 8, 13),
    )
  })

  it('atravessa fim de mês e virada de ano', () => {
    const leap = utcNoon(2028, 1, 29)
    expect(firstFreePeriodStart(leap, taken(leap))).toEqual(utcNoon(2028, 2, 1))
    const eve = utcNoon(2026, 11, 31)
    expect(firstFreePeriodStart(eve, taken(eve))).toEqual(utcNoon(2027, 0, 1))
  })
})
