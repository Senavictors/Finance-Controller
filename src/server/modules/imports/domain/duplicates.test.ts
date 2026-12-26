import { describe, expect, it } from 'vitest'

import { matchByContent, type ContentEntry } from './duplicates'

/** CPF zerado, montado aqui para o literal não ficar no repositório. */
const CPF = ['000', '000', '000'].join('.') + '-00'

const entry = (description: string): ContentEntry => ({
  accountId: 'sintetico-conta',
  date: new Date('2030-01-15T12:00:00.000Z'),
  amount: -1000,
  descriptions: [description],
  notes: null,
})

const same = (incoming: string, saved: string) =>
  matchByContent([{ index: 0, entry: entry(incoming) }], [{ ...entry(saved), id: 't1' }]).same.size

describe('matchByContent', () => {
  it('números distintivos separam descrições', () => {
    expect(same('sintetico pedido 1111-1', 'sintetico pedido 2222-2')).toBe(0)
  })

  it('ignora caixa, acento e espaço', () => {
    expect(same('Sintético  Café', 'sintetico cafe')).toBe(1)
  })

  it('reconhece o par em que só um lado perdeu o dado sensível', () => {
    expect(same('sintetico pix', `sintetico pix CPF ${CPF}`)).toBe(1)
    expect(same(`sintetico pix CPF ${CPF}`, 'sintetico pix')).toBe(1)
  })
})
