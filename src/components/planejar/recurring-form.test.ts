import { describe, expect, it } from 'vitest'
import { createSeriesSchema } from '@/server/modules/recurring/http/schemas'
import {
  buildRecurringBody,
  buildRecurringRRule,
  emptyRecurringForm,
  shortMonthHint,
  type RecurringFormState,
} from './recurring-form'

const form = (overrides: Partial<RecurringFormState> = {}): RecurringFormState => ({
  ...emptyRecurringForm('2026-12-10', 'acc'),
  name: ' Internet ',
  amountCents: 10_000,
  ...overrides,
})

describe('formulário de recorrência', () => {
  it('dia 31 usa BYSETPOS e mostra a dica', () => {
    const state = form({ dayOfMonth: '31' })
    expect(buildRecurringRRule(state)).toBe('FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1')
    expect(shortMonthHint(state)).toContain('último dia')
    expect(shortMonthHint(form({ dayOfMonth: '28' }))).toBeNull()
  })

  it('último dia, semanal e anual', () => {
    expect(buildRecurringRRule(form({ frequency: 'MONTHLY_LAST' }))).toBe(
      'FREQ=MONTHLY;BYMONTHDAY=-1',
    )
    expect(buildRecurringRRule(form({ frequency: 'WEEKLY', weekdays: ['FR', 'MO'] }))).toBe(
      'FREQ=WEEKLY;BYDAY=MO,FR',
    )
    expect(buildRecurringRRule(form({ frequency: 'YEARLY' }))).toBe('FREQ=YEARLY')
  })

  it('monta o corpo da rota', () => {
    expect(buildRecurringBody(form({ toAccountId: 'ignorada' }))).toEqual({
      ok: true,
      body: {
        kind: 'BILL',
        name: 'Internet',
        amount: 10_000,
        accountId: 'acc',
        rrule: 'FREQ=MONTHLY;BYMONTHDAY=10',
        dtstart: '2026-12-10',
        autoConfirm: false,
      },
    })
  })

  it('o corpo passa no schema de POST /api/recurring', () => {
    const variants: Partial<RecurringFormState>[] = [
      { categoryId: 'cat', dayOfMonth: '31' },
      { kind: 'TRANSFER', toAccountId: 'outra', frequency: 'MONTHLY_LAST' },
      { kind: 'INCOME', frequency: 'WEEKLY', weekdays: ['MO'] },
      { kind: 'TAX', frequency: 'YEARLY', autoConfirm: true },
    ]
    for (const overrides of variants) {
      const result = buildRecurringBody(form(overrides))
      expect(result.ok && createSeriesSchema.safeParse(result.body).success).toBe(true)
    }
  })

  it('aponta o que falta', () => {
    const result = buildRecurringBody(
      form({ name: '', amountCents: 0, dayOfMonth: '40', kind: 'TRANSFER' }),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(['amount', 'name', 'rrule', 'toAccountId'])
    }
  })
})
