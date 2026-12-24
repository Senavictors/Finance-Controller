import { describe, expect, it } from 'vitest'

import { merchantDisplayName, normalizeMerchantKey } from './normalize-merchant'

describe('normalizeMerchantKey (CA-01)', () => {
  it.each([
    ['iFood *Restaurante 12', 'ifood'],
    ['IFOOD', 'ifood'],
    ['Uber Trip', 'uber'],
    ['UBER *TRIP 8821', 'uber'],
    ['Pix Padaria Central', 'padaria central'],
    ['compra amazon.com.br', 'amazon'],
    ['Mercado Livre*Pedido', 'mercado livre'],
    ['açaí da vila', 'acai vila'],
    ['   ', ''],
    ['', ''],
    ['99', '99'],
    ['Netflix.com', 'netflix'],
    ['PAG*Farmacia 03', 'farmacia'],
    ['Posto 24h', 'posto'],
    ['Spotify', 'spotify'],
    ['iFood iFood', 'ifood'],
  ])('%j => %j', (input, expected) => {
    expect(normalizeMerchantKey(input)).toBe(expected)
  })

  it.each([
    ['Compra no débito - Padaria Central', 'padaria central'],
    ['compra no débito padaria central', 'padaria central'],
    ['Compra - Padaria Central', 'padaria central'],
    ['pgto credito Loja Sintética', 'loja sintetica'],
    ['www.lojasintetica.com', 'lojasintetica'],
    ['Loja Sintetica (2/10)', 'loja sintetica'],
    ['Casa de Bolos da Esquina', 'casa bolos'],
    ['pix', ''],
    ['Compra - ', ''],
    ['de da', ''],
    ['***', ''],
    ['Pagina Um', 'pagina um'],
  ])('extra: %j => %j', (input, expected) => {
    expect(normalizeMerchantKey(input)).toBe(expected)
  })

  it('é estável para o nome de exibição e para texto decomposto (NFD)', () => {
    for (const raw of ['Açaí da Vila', 'PAG*Farmacia 03', 'pix padaria central']) {
      expect(normalizeMerchantKey(merchantDisplayName(raw))).toBe(normalizeMerchantKey(raw))
      expect(normalizeMerchantKey(raw.normalize('NFD'))).toBe(normalizeMerchantKey(raw))
    }
  })
})

describe('merchantDisplayName', () => {
  it.each([
    ['açaí da vila', 'Açaí da vila'],
    ['ifood', 'iFood'],
    ['PADARIA SINTETICA 02', 'PADARIA SINTETICA'],
    ['pix padaria central', 'Padaria central'],
    ['   ', ''],
  ])('%j => %j', (input, expected) => {
    expect(merchantDisplayName(input)).toBe(expected)
  })
})
