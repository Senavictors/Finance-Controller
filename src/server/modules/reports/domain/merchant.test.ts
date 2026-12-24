import { describe, expect, it } from 'vitest'

import { merchantKey, merchantName } from './merchant'

describe('merchantName', () => {
  it.each([
    ['UBER UBER *TRIP HELP.U', 'Uber'],
    ['Compra no débito - Uber UBER *TRIP HELP.U', 'Uber'],
    ['Estorno - Compra no débito - Uber UBER *TRIP HELP.U', 'Uber'],
    ['DL *UberRides', 'Uber'],
    ['UBER * PENDING', 'Uber'],
    ['Transferência enviada pelo Pix - 99 TECNOLOGIA LTDA - documento - BANCO X (0000)', '99'],
    ['IFD*RESTAURANTE SINTETICO', 'iFood'],
    [
      'Transferência enviada pelo Pix - Fulana de Tal - documento - BANCO X (0000)',
      'Fulana de Tal',
    ],
    ['PADARIA SINTETICA *FILIAL 2', 'PADARIA SINTETICA'],
    ['PG *Loja Sintética', 'Loja Sintética'],
    ['Mercado MERCADO Central', 'Mercado Central'],
    ['  Loja   Qualquer  ', 'Loja Qualquer'],
  ])('%s => %s', (input, expected) => {
    expect(merchantName(input)).toBe(expected)
  })

  it('a chave ignora acento e caixa', () => {
    expect(merchantKey('Compra no débito - PADARIA SÃO JOÃO')).toBe(merchantKey('Padaria Sao Joao'))
  })

  it('não confunde a marca uber com palavras que só começam igual', () => {
    expect(merchantName('Uberlandia Supermercado')).toBe('Uberlandia Supermercado')
    expect(merchantName('Uberaba Padaria')).toBe('Uberaba Padaria')
    expect(merchantName('UBERTRIP')).toBe('Uber')
  })

  it('nunca devolve vazio', () => {
    expect(merchantName('*')).toBe('*')
  })
})
