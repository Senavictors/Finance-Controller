import { describe, expect, it } from 'vitest'
import { getCycleBounds } from './cycle'
import { previewCapture, type PreviewInput } from './preview'

const card = { type: 'CREDIT_CARD', closingDay: 25, dueDay: 5, creditLimit: 100_000 }
const payDay5 = (today: string) => getCycleBounds(today, { mode: 'INCOME_CYCLE', payDay: 5 })

function input(overrides: Partial<PreviewInput> = {}): PreviewInput {
  const today = overrides.today ?? '2026-10-20'
  return {
    kind: 'EXPENSE',
    isRefund: false,
    amountCents: 10_000,
    installments: null,
    date: today,
    today,
    account: card,
    cycle: payDay5(today),
    ...overrides,
  }
}

describe('previewCapture', () => {
  it.each([
    ['2026-10-25', '2026-10', '2026-11', '2026-10-25', '2026-11-05'],
    ['2026-10-26', '2026-10', '2026-12', '2026-11-25', '2026-12-05'],
  ])('compra em %s (fecha 25, vence 5)', (date, _month, key, closingDate, dueDate) => {
    const preview = previewCapture(input({ date }))
    expect(preview.statement).toMatchObject({ key, closingDate, dueDate })
  })

  it('fatura atual e dias até o vencimento', () => {
    expect(previewCapture(input()).statement).toMatchObject({
      isCurrent: true,
      daysUntilDue: 16,
    })
    expect(previewCapture(input({ date: '2026-10-26' })).statement?.isCurrent).toBe(false)
  })

  it('parcelado na virada de ano, soma exata', () => {
    const preview = previewCapture(
      input({
        today: '2026-12-30',
        installments: { count: 3 },
        amountCents: 10_000,
      }),
    )
    expect(preview.schedule.map((s) => [s.n, s.amountCents, s.statementKey])).toEqual([
      [1, 3334, '2027-02'],
      [2, 3333, '2027-03'],
      [3, 3333, '2027-04'],
    ])
    expect(preview.schedule[0]).toMatchObject({ date: '2026-12-30', dueDate: '2027-02-05' })
  })

  it('vencimento depois do fim do ciclo não pesa no caixa', () => {
    const preview = previewCapture(input())
    expect(preview.statement?.dueDate).toBe('2026-11-05')
    expect(preview.impactsCycleCash).toBe(false)
  })

  it('vencimento dentro do ciclo pesa no caixa', () => {
    const preview = previewCapture(input({ account: { ...card, dueDay: 1 } }))
    expect(preview.statement?.dueDate).toBe('2026-11-01')
    expect(preview.impactsCycleCash).toBe(true)
  })

  it.each([
    { ...card, closingDay: null },
    { ...card, dueDay: null },
    { ...card, creditLimit: null },
  ])('cartão sem configuração', (account) => {
    expect(previewCapture(input({ account }))).toEqual({
      status: 'CLEARED',
      statement: null,
      schedule: [],
      impactsCycleCash: false,
      cardNotConfigured: true,
    })
  })

  it('conta de caixa pesa no ciclo; data futura é PLANNED', () => {
    const account = { type: 'CHECKING', closingDay: null, dueDay: null }
    expect(previewCapture(input({ account, date: '2026-10-21' }))).toEqual({
      status: 'PLANNED',
      statement: null,
      schedule: [],
      impactsCycleCash: true,
      cardNotConfigured: false,
    })
    expect(previewCapture(input({ account })).status).toBe('CLEARED')
  })
})
