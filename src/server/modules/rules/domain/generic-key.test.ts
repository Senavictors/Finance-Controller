import { describe, expect, it } from 'vitest'

import { isGenericMerchantKey, specificPartOf } from './generic-key'

describe('isGenericMerchantKey', () => {
  it.each([
    'transferencia enviada',
    'pagamento boleto',
    'ted enviada',
    'enviado sintetico',
    'pix',
    'doc',
    'saque',
    'deposito',
    'debito conta',
    'tarifa',
    'compra debito',
    'ab',
    '1234',
    '',
  ])('%s é genérica', (key) => expect(isGenericMerchantKey(key)).toBe(true))

  it.each(['padaria sintetica', 'sintetico feira', 'banco sintetico'])('%s identifica', (key) =>
    expect(isGenericMerchantKey(key)).toBe(false),
  )
})

describe('specificPartOf', () => {
  it.each([
    [
      'Transferência enviada pelo Pix - PESSOA SINTETICA - BANCO FICTICIO Agência: 1',
      'PESSOA SINTETICA',
    ],
    ['Pagamento de boleto efetuado - EMPRESA SINTETICA', 'EMPRESA SINTETICA'],
    ['TED ENVIADA PESSOA SINTETICA', 'PESSOA SINTETICA'],
  ])('%s', (raw, expected) => expect(specificPartOf(raw)).toBe(expected))

  it.each([
    'Transferência enviada pelo Pix',
    'Pix enviado - ANA - BANCO FICTICIO',
    'TED ENVIADA 000123',
  ])('%s não tem parte suficiente', (raw) => expect(specificPartOf(raw)).toBeNull())
})
