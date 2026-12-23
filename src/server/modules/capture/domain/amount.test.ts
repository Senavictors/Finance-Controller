import { describe, expect, it } from 'vitest'
import { findAmountCandidates, MAX_AMOUNT_CENTS, parseAmountToken } from './amount'

describe('parseAmountToken', () => {
  it.each([
    ['42,90', 4290],
    ['42.90', 4290],
    ['1.250,00', 125000],
    ['1250,00', 125000],
    ['2.400', 240000],
    ['1.250.000', 125000000],
    ['1.5', 150],
    ['8', 800],
    ['8,5', 850],
    ['0,01', 1],
    ['R$42,90', 4290],
    ['19,99', 1999],
  ])('"%s" são %i centavos', (token, cents) => {
    expect(parseAmountToken(token)).toEqual({ cents })
  })

  it.each(['1.2500', '12,345', '1,2,3', '1.25,00', '0.500', '1..2', 'abc', '2k', ''])(
    '"%s" é ambíguo',
    (token) => {
      expect(parseAmountToken(token)).toEqual({ error: 'AMBIGUOUS' })
    },
  )

  it.each(['0', '0,00', '-10'])('"%s" é zero ou negativo', (token) => {
    expect(parseAmountToken(token)).toEqual({ error: 'ZERO' })
  })

  it('recusa o que não cabe na coluna Int', () => {
    expect(parseAmountToken('21474836,47')).toEqual({ cents: MAX_AMOUNT_CENTS })
    expect(parseAmountToken('21474836,48')).toEqual({ error: 'AMBIGUOUS' })
  })
})

describe('findAmountCandidates', () => {
  it('acha os valores na ordem, sem datas nem parcelas', () => {
    const found = findAmountCandidates('r$ 10 e 20 reais 15/09 10x')
    expect(found.map((m) => m.result)).toEqual([{ cents: 1000 }, { cents: 2000 }])
  })
})
