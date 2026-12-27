import { describe, expect, it } from 'vitest'

import { DAY_SUM_MAX_CANDIDATES, DAY_SUM_MAX_PARTS, findDaySum } from './day-sum'

const items = (...amounts: number[]) => amounts.map((amount) => ({ amount }))
const amounts = (found: Array<{ amount: number }> | null) => found?.map((item) => item.amount)

describe('soma de lançamentos do dia', () => {
  it('acha as duas partes de um valor dividido', () => {
    expect(amounts(findDaySum(-10_000, items(-4500, -900, -5500)))).toEqual([-5500, -4500])
  })

  it('prefere o menor grupo', () => {
    expect(findDaySum(-100, items(-10, -20, -70, -60, -40))).toHaveLength(2)
  })

  it('exige o mesmo sinal e ao menos duas partes', () => {
    expect(findDaySum(-100, items(45, 55))).toBeNull()
    expect(findDaySum(-100, items(-100))).toBeNull()
    expect(findDaySum(-100, items(-45, -54))).toBeNull()
    expect(findDaySum(-100, [])).toBeNull()
  })

  it('limita o tamanho do grupo', () => {
    const parts = (count: number) => items(...Array<number>(count).fill(-10))
    const max = DAY_SUM_MAX_PARTS
    expect(findDaySum(-10 * max, parts(max))).toHaveLength(max)
    expect(findDaySum(-10 * (max + 1), parts(max + 1))).toBeNull()
  })

  it('olha só os maiores candidatos do dia', () => {
    const noise = Array<number>(DAY_SUM_MAX_CANDIDATES).fill(-90)
    expect(findDaySum(-100, items(...noise, -60, -40))).toBeNull()
  })
})
