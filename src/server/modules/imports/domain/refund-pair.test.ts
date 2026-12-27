import { describe, expect, it } from 'vitest'

import { REFUND_WINDOW_DAYS, pairRefunds, type RefundSide } from './refund-pair'

const side = (key: string, description: string, patch: Partial<RefundSide> = {}): RefundSide => ({
  key,
  accountId: 'a1',
  date: new Date('2026-10-10T12:00:00.000Z'),
  amount: 6000,
  descriptions: [description],
  ...patch,
})
const refund = side('r', 'Estorno - Compra no débito - SINTETICO LOJA')
const purchase = (patch: Partial<RefundSide> = {}, key = 'p') =>
  side(key, 'Compra no débito - Sintético Loja', patch)
const daysBefore = (days: number) => ({
  date: new Date(refund.date.getTime() - days * 86_400_000),
})

describe('par de compra e estorno', () => {
  it('casa no mesmo dia e até o limite de dias antes, sem acento nem caixa', () => {
    for (const days of [0, REFUND_WINDOW_DAYS]) {
      expect([...pairRefunds([refund], [purchase(daysBefore(days))])]).toEqual([['r', 'p']])
    }
  })

  it.each([
    ['compra depois do estorno', daysBefore(-1)],
    ['fora da janela', daysBefore(REFUND_WINDOW_DAYS + 1)],
    ['outro valor', { amount: 6001 }],
    ['outra conta', { accountId: 'a2' }],
    ['outra descrição', { descriptions: ['sintetico outra coisa'] }],
    ['descrição curta demais', { descriptions: ['loja'] }],
  ])('não casa: %s', (_label, patch) => {
    expect(pairRefunds([refund], [purchase(patch)]).size).toBe(0)
  })

  it('não escolhe entre duas compras nem entre dois estornos', () => {
    expect(pairRefunds([refund], [purchase(), purchase({}, 'q')]).size).toBe(0)
    expect(pairRefunds([refund, { ...refund, key: 's' }], [purchase()]).size).toBe(0)
  })
})
