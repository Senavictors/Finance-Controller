import { describe, expect, it } from 'vitest'

import {
  activeCards,
  cardHref,
  dueLabel,
  entryView,
  limitPercent,
  limitTone,
  selectCard,
  statementBadge,
  statementTitle,
  type CardOption,
} from './cartoes-ui'

const card = (id: string, extra: Partial<CardOption> = {}): CardOption => ({
  id,
  name: id,
  type: 'CREDIT_CARD',
  isArchived: false,
  creditLimit: 200_000,
  closingDay: 25,
  dueDay: 5,
  ...extra,
})

describe('seleção de cartão', () => {
  it('ignora arquivados e contas que não são cartão', () => {
    const cards = activeCards([
      card('a'),
      card('b', { isArchived: true }),
      card('c', { type: 'CHECKING' }),
    ])
    expect(cards.map((c) => c.id)).toEqual(['a'])
  })

  it('usa o da URL e cai no primeiro', () => {
    const cards = [card('a'), card('b')]
    expect(selectCard(cards, 'b')?.id).toBe('b')
    expect(selectCard(cards, 'zzz')?.id).toBe('a')
    expect(selectCard([], undefined)).toBeUndefined()
  })

  it('monta os links', () => {
    expect(cardHref('a')).toBe('/cartoes?cartao=a')
    expect(cardHref('a', '2026-11')).toBe('/cartoes?cartao=a&fatura=2026-11#compras')
  })
})

describe('rótulos', () => {
  it('vencimento', () => {
    const today = new Date('2026-12-24T12:00:00.000Z')
    const title = (iso: string) => statementTitle(new Date(`${iso}T12:00:00.000Z`), today)
    expect(title('2026-11-05')).toBe('Fatura de 05/11')
    expect(title('2025-11-05')).toBe('Fatura de 05/11/2025')
    expect(title('2027-01-05')).toBe('Fatura de 05/01/2027')
    expect(dueLabel(31)).toBe('vence em 31 dias')
    expect(dueLabel(1)).toBe('vence em 1 dia')
    expect(dueLabel(0)).toBe('vence hoje')
    expect(dueLabel(-3)).toBe('venceu há 3 dias')
  })

  it('status em pt-BR; paga não mostra prazo; vencida em atraso', () => {
    const base = { daysToDue: -2, paid: 0, total: 1_000 }
    expect(statementBadge({ ...base, status: 'OPEN', daysToDue: 4 })).toMatchObject({
      label: 'aberta',
      due: 'vence em 4 dias',
      dueLate: false,
    })
    expect(statementBadge({ ...base, status: 'CLOSED', daysToDue: 4 }).label).toBe('fechada')
    expect(statementBadge({ ...base, status: 'OVERDUE' })).toMatchObject({
      label: 'vencida',
      tone: 'pend',
      dueLate: true,
    })
    expect(statementBadge({ ...base, status: 'PAID', paid: 1_000 })).toMatchObject({
      label: 'paga',
      due: null,
    })
    expect(statementBadge({ ...base, status: 'PAID', total: 0 }).label).toBe('sem valor a pagar')
  })

  it('percentual do limite', () => {
    expect(limitPercent(124_000, 200_000)).toBe(62)
    expect(limitPercent(0, 0)).toBe(0)
    expect(limitPercent(34_202, 30_000)).toBe(100)
    expect(limitTone(62)).toBe('iris')
    expect(limitTone(90)).toBe('pend')
    expect(limitTone(101)).toBe('out')
  })

  it('cobrança positiva; estorno e pagamento em tom in', () => {
    const txn = {
      id: 't',
      date: new Date('2026-10-04T12:00:00.000Z'),
      description: 'Mercado',
      amount: -24_000,
      kind: 'EXPENSE' as const,
      refundOfId: null,
      occurrenceKey: null,
      status: 'PENDING' as const,
      tags: [] as string[],
    }
    const back = { ...txn, amount: 5_000, kind: 'ADJUSTMENT' as const }
    expect(entryView({ ...back, tags: ['estorno'] }, null)).toMatchObject({
      tone: 'info',
      subtitle: '04/10 · Estorno',
    })
    expect(entryView({ ...back, tags: ['estorno', 'pix'] }, null).subtitle).toBe(
      '04/10 · Reembolso',
    )
    expect(entryView(txn, { number: 3, count: 10 })).toMatchObject({
      cents: 24_000,
      tone: 'neutral',
      subtitle: '04/10 · parcela 3/10',
    })
    expect(
      entryView({ ...txn, amount: 5_000, kind: 'INCOME', refundOfId: 'x' }, null),
    ).toMatchObject({ cents: 5_000, tone: 'info', subtitle: '04/10 · Estorno' })
    expect(entryView({ ...txn, amount: 5_000, kind: 'CARD_PAYMENT' }, null).subtitle).toContain(
      'Pagamento',
    )
  })
})
