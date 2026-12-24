import { describe, expect, it } from 'vitest'

import { alignCardSigns, inferNonSpendingKind } from './classify'
import type { ParsedRow } from './types'

const row = (amountCents: number, description: string): ParsedRow => ({
  date: new Date('2026-09-10T12:00:00.000Z'),
  amountCents,
  description,
})

describe('inferNonSpendingKind', () => {
  it.each([
    'FATURA PAGA BANCO EXEMPLO',
    'Pagamento de fatura',
    'PAGTO FATURA CARTAO EXEMPLO',
    'PGTO FATURA',
    'Pagamento cartão de crédito',
    'INT PAG FATURA CARTAO',
    'PAGTO FATURA NUBANK',
    'PAGAMENTO FATURA DO ITAUCARD',
    'PAGAMENTO FATURA VISA',
    'PAGTO FATURA MASTERCARD',
    'PAGAMENTO DE FATURA - 12/2026',
    'PAGAMENTO CARTAO CREDITO',
    'PGTO FAT CARTAO',
    'PAG FATURA CARTAO NUBANK',
  ])('conta: "%s" é pagamento de fatura', (description) => {
    expect(inferNonSpendingKind(description, false)).toBe('CARD_PAYMENT')
  })

  it.each([
    'TED MESMA TITULARIDADE',
    'Transferência entre contas',
    'APLICACAO RDB',
    'Resgate CDB Exemplo',
    'APLIC AUTOMATICA',
    'Dinheiro guardado',
  ])('conta: "%s" é transferência própria', (description) => {
    expect(inferNonSpendingKind(description, false)).toBe('TRANSFER')
  })

  it.each([
    'MERCADO EXEMPLO',
    'PIX ENVIADO PESSOA TESTE',
    'TRANSFERENCIA RECEBIDA TITULAR EXEMPLO',
    'PAGAMENTO DE BOLETO EMPRESA EXEMPLO',
    'RESGATE DE EMPRESTIMO',
    'LOJA FATURAMENTO EXEMPLO',
    'PAGTO FATURA TELEFONIA EXEMPLO',
    'PAGAMENTO DE FATURA ENERGIA EXEMPLO',
    'PGTO FATURA INTERNET',
    'SEGURO CARTAO FATURA DO CARTAO',
    'MERCADO FATURA PAGA EXEMPLO',
  ])('conta: "%s" entra normalmente', (description) => {
    expect(inferNonSpendingKind(description, false)).toBeUndefined()
  })

  it('fatura: pagamento recebido é reconhecido; compra e transferência não', () => {
    expect(inferNonSpendingKind('Pagamento recebido', true)).toBe('CARD_PAYMENT')
    expect(inferNonSpendingKind('PAGAMENTO EFETUADO', true)).toBe('CARD_PAYMENT')
    expect(inferNonSpendingKind('Pagamento em 15 SET', true)).toBe('CARD_PAYMENT')
    expect(inferNonSpendingKind('PAGAMENTO RECEBIDO - OBRIGADO', true)).toBe('CARD_PAYMENT')
    expect(inferNonSpendingKind('PAGAMENTOS EXEMPLO LOJA', true)).toBeUndefined()
    expect(inferNonSpendingKind('BAR MUITO OBRIGADO', true)).toBeUndefined()
    expect(inferNonSpendingKind('RESTAURANTE OBRIGADO', true)).toBeUndefined()
    expect(inferNonSpendingKind('PAGTO*LOJA EXEMPLO', true)).toBeUndefined()
    expect(inferNonSpendingKind('PAGTO FATURA', true)).toBe('CARD_PAYMENT')
    for (const description of [
      'PAGAMENTO - OBRIGADO',
      'PAGAMENTO OBRIGADO',
      'PAGTO DEBITO AUTOMATICO',
      'PAGAMENTO DEBITO AUTOMATICO',
      'PAGTO. POR DEB EM C/C',
      'PAGAMENTO ON LINE',
      'PAGAMENTO COM SALDO',
      'PAGAMENTO-BOLETO',
      'PGTO RECEBIDO',
    ]) {
      expect(inferNonSpendingKind(description, true), description).toBe('CARD_PAYMENT')
    }
    expect(inferNonSpendingKind('APLICACAO RDB', true)).toBeUndefined()
  })
})

describe('alignCardSigns', () => {
  it('inverte quando as compras vêm positivas, e o pagamento passa a ser crédito', () => {
    const result = alignCardSigns([
      row(4290, 'MERCADO EXEMPLO'),
      row(10000, 'LOJA EXEMPLO'),
      row(-1500, 'ESTORNO LOJA EXEMPLO'),
      row(-30000, 'Pagamento recebido'),
      row(0, 'AJUSTE'),
    ])
    expect(result.inverted).toBe(true)
    expect(result.rows.map((item) => item.amountCents)).toEqual([-4290, -10000, 1500, 30000, 0])
  })

  it('mantém quando as compras já vêm negativas, mesmo com pagamentos positivos', () => {
    const rows = [
      row(-4290, 'MERCADO EXEMPLO'),
      row(30000, 'Pagamento recebido'),
      row(20000, 'PAGAMENTO EFETUADO'),
    ]
    const result = alignCardSigns(rows)
    expect(result.inverted).toBe(false)
    expect(result.rows).toEqual(rows)
  })

  it('empate não inverte', () => {
    expect(alignCardSigns([row(100, 'A'), row(-100, 'B')]).inverted).toBe(false)
  })
})

describe('inferNonSpendingKind: bordas da terceira revisão', () => {
  it.each([
    'PAGTO FATURA 000123 ENERGIA EXEMPLO',
    'PAGAMENTO DE FATURA 12 CLARO',
    'PAGAMENTO FATURA 09/2026 - ENERGIA EXEMPLO',
    'PAGTO FATURA CAIXA SEGUROS EXEMPLO',
  ])('conta de consumo com número ou nome depois de "fatura" continua gasto: %s', (description) => {
    expect(inferNonSpendingKind(description, false)).toBeUndefined()
  })

  it.each([
    'PAGAMENTO ONLINE LOJA EXEMPLO',
    'PAGAMENTO EM 3X LOJA EXEMPLO',
    'PAGAMENTO DEB SERVICO EXEMPLO',
  ])('na fatura, loja com "pagamento" no nome continua gasto: %s', (description) => {
    expect(inferNonSpendingKind(description, true)).toBeUndefined()
  })

  it.each(['Pagamento em 15 SET', 'PAGAMENTO EM 15/09', 'PAGAMENTO ONLINE', 'PAGTO DEBITO'])(
    'na fatura, pagamento continua fora: %s',
    (description) => {
      expect(inferNonSpendingKind(description, true)).toBe('CARD_PAYMENT')
    },
  )
})
