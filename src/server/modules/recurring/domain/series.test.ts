import { describe, expect, it } from 'vitest'
import { RecurringError, isRecurringError } from './errors'
import { signedSeriesAmount, validateSeries } from './series'

const base = {
  kind: 'BILL' as const,
  name: 'Fictícia',
  accountId: 'a',
  toAccountId: null,
  amountTolerancePct: 10,
  dayTolerance: 3,
  rrule: 'FREQ=MONTHLY;BYMONTHDAY=5',
  dtstart: '2026-10-05',
  until: null,
}

describe('série', () => {
  it('sinal pelo tipo', () => {
    expect(signedSeriesAmount('INCOME', 100)).toBe(100)
    for (const kind of ['BILL', 'SUBSCRIPTION', 'TRANSFER', 'TAX', 'LOAN_INSTALLMENT'] as const) {
      expect(signedSeriesAmount(kind, 100)).toBe(-100)
    }
    for (const bad of [0, -1, 1.5, 3_000_000_000]) {
      expect(() => signedSeriesAmount('BILL', bad)).toThrow(RecurringError)
    }
  })

  it('aceita a série válida e a transferência com destino', () => {
    expect(() => validateSeries(base)).not.toThrow()
    expect(() =>
      validateSeries({ ...base, kind: 'TRANSFER', toAccountId: 'b', until: '2026-12-01' }),
    ).not.toThrow()
  })

  it.each([
    { kind: 'OUTRO' as never },
    { name: ' ' },
    { kind: 'TRANSFER' as const },
    { kind: 'TRANSFER' as const, toAccountId: 'a' },
    { toAccountId: 'b' },
    { amountTolerancePct: 101 },
    { dayTolerance: -1 },
    { dtstart: '2026-02-30' },
    { until: '2026-01-01' },
    { rrule: 'FREQ=FOO' },
  ])('rejeita %j', (over) => {
    let caught: unknown
    try {
      validateSeries({ ...base, ...over })
    } catch (error) {
      caught = error
    }
    expect(isRecurringError(caught)).toBe(true)
  })
})
