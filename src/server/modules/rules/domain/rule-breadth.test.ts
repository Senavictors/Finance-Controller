import { describe, expect, it } from 'vitest'

import { assessRuleBreadth } from './rule-breadth'

const contains = (value: string) => ({ field: 'rawDescription', op: 'contains', value }) as const

describe('assessRuleBreadth', () => {
  it('barra palavra genérica que a lista não conhece', () => {
    const origin = 'sintetico-operacao-xyz PESSOA SINTETICA'
    const others = ['ALFA', 'BETA', 'GAMA'].map((n) => `sintetico-operacao-xyz EMPRESA ${n}`)
    const verdict = assessRuleBreadth(contains('sintetico-operacao-xyz'), origin, [
      origin,
      ...others,
      others[0]!,
    ])
    expect(verdict).toEqual({
      tooBroad: true,
      transactions: 4,
      counterparts: 3,
      examples: others,
    })
  })

  it('aceita até 2 contrapartes além da original', () => {
    const verdict = assessRuleBreadth(contains('EMPRESA'), 'EMPRESA TESTE', [
      'EMPRESA ALFA',
      'EMPRESA BETA',
    ])
    expect(verdict).toMatchObject({ tooBroad: false, counterparts: 2 })
  })

  it('o mesmo estabelecimento com data, número ou caixa diferentes conta como um só', () => {
    const descriptions = Array.from(
      { length: 10 },
      (_, i) => `Padaria Sintetica 0${i}/10 ${10000 + i}`,
    )
    expect(
      assessRuleBreadth(
        { field: 'merchantKey', op: 'equals', value: 'padaria sintetica' },
        'PADARIA SINTETICA',
        descriptions,
      ),
    ).toMatchObject({ tooBroad: false, counterparts: 0, transactions: 0 })
  })
})
