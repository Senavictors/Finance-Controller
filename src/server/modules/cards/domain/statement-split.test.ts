import { describe, expect, it } from 'vitest'

import { splitStatement, type SplitTxn } from './statement-split'

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const today = day('2026-12-30')

const txn = (amount: number, extra: Partial<SplitTxn> = {}): SplitTxn => ({
  kind: 'EXPENSE',
  amount,
  status: 'PENDING',
  date: today,
  seriesId: null,
  ...extra,
})
const subscription = (amount: number, iso: string) =>
  txn(amount, { status: 'PLANNED', date: day(iso), seriesId: 'sintetico-serie' })

describe('splitStatement', () => {
  it('assinatura futura é previsto, também na virada do ano', () => {
    const split = splitStatement([txn(-80_000), subscription(-60_000, '2027-01-05')], today)
    expect(split.billed).toMatchObject({ net: 80_000, open: 80_000 })
    expect(split.predicted).toBe(60_000)
  })

  it('parcela futura de compra (PLANNED sem série) é cobrado, não previsto', () => {
    const split = splitStatement(
      [txn(-10_000, { status: 'PLANNED', date: day('2027-01-05') })],
      today,
    )
    expect(split).toMatchObject({ billed: { open: 10_000 }, predicted: 0 })
  })

  it('no dia da data, ou já efetivada, a assinatura deixa de ser prevista', () => {
    const split = splitStatement(
      [
        subscription(-1_000, '2026-12-30'),
        txn(-2_000, { status: 'CLEARED', date: day('2027-01-05'), seriesId: 'sintetico-serie' }),
      ],
      today,
    )
    expect(split).toMatchObject({ billed: { open: 3_000 }, predicted: 0 })
  })
})
