import { describe, expect, it } from 'vitest'

import { merchantKeyOf } from '../application/rules-service'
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

describe('descrições apontadas pelo QA', () => {
  it.each([
    'Pagamento de convenio',
    'DEBITO EM CONTA CONVENIO',
    'Pagamento efetuado - Internet Banking',
    'DOC ELETRONICO',
    'Transferência enviada pelo Pix - BANCO DO BRASIL SA',
    'Pix enviado - CAIXA ECONOMICA FEDERAL',
    'SAQUE BANCO24HORAS',
    'SAQUE CAIXA ELETRONICO',
    'valor adicionado',
    'ajuste a',
    'juros mora',
    'IOF MULTA ENCARGOS',
    'RESGATE APLICACAO',
    'Reembolso recebido pelo Pix',
    'PIX ENVIADO LTDA ME EIRELI EPP S/A',
  ])('%s não vira regra', (raw) => {
    const key = merchantKeyOf(raw)
    expect(key === '' || isGenericMerchantKey(key)).toBe(true)
    expect(specificPartOf(raw)).toBeNull()
  })

  it.each([
    ['Reembolso recebido pelo Pix - Fulano de Teste', 'FULANO DE TESTE'],
    ['Pagamento de convenio - Prefeitura Municipal', 'PREFEITURA MUNICIPAL'],
    ['Pix enviado - EMPRESA TESTE LTDA', 'EMPRESA TESTE LTDA'],
  ])('%s usa a contraparte', (raw, expected) => {
    expect(isGenericMerchantKey(merchantKeyOf(raw))).toBe(true)
    expect(specificPartOf(raw)).toBe(expected)
  })
})
