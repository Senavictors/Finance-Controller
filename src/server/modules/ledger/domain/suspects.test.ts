import { describe, expect, it } from 'vitest'

import { findSuspects, type SuspectTxn } from './suspects'
import type { TxnStatus } from './types'

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
let seq = 0
const txn = (
  amount: number,
  date = '2026-09-10',
  status: TxnStatus = 'CLEARED',
  description = `sintetico-${seq + 1}`,
): SuspectTxn => ({ id: `t${++seq}`, amount, date: day(date), status, description })

const run = (difference: number, txns: SuspectTxn[]) =>
  findSuspects({ accountType: 'CHECKING', asOfDate: day('2026-10-01'), difference, txns })
const kinds = (difference: number, txns: SuspectTxn[]) => run(difference, txns).map((s) => s.kind)

describe('findSuspects', () => {
  it('pendente de valor igual vem primeiro; vencidos depois', () => {
    expect(
      kinds(-1500, [txn(-900, '2026-09-01', 'PLANNED'), txn(-1500, '2026-09-20', 'PENDING')]),
    ).toEqual(['EXACT_MATCH_PENDING', 'OVERDUE_PENDING'])
  })

  it('soma de 2 ou 3 pendentes', () => {
    const found = run(-600, [
      txn(-100, '2026-09-02', 'PENDING'),
      txn(-200, '2026-09-03', 'PENDING'),
      txn(-300, '2026-09-04', 'PENDING'),
    ])
    expect(found[0]).toMatchObject({ kind: 'SAME_SIGN_PENDING_SUM', amountSum: -600 })
    expect(found[0]!.items).toHaveLength(3)
  })

  it('duplicata a um dia, com descrição normalizada', () => {
    const found = run(2500, [
      txn(-2500, '2026-09-10', 'CLEARED', 'sintetico Padaria'),
      txn(-2500, '2026-09-11', 'CLEARED', 'SINTETICO  padaria'),
    ])
    expect(found.map((s) => s.kind)).toEqual(['POSSIBLE_DUPLICATE'])
    expect(found[0]!.reason).toContain('provável duplicata')
  })

  it('valor igual efetivado e lançamento posterior', () => {
    expect(kinds(-700, [txn(-700), txn(-700, '2026-10-02')])).toEqual([
      'EXACT_AMOUNT',
      'FUTURE_DATED',
    ])
  })

  it('nada explica: dica com o valor; diferença zero: vazio', () => {
    expect(run(-1234, [])[0]).toMatchObject({ kind: 'MISSING_ENTRY_HINT', transactionIds: [] })
    expect(run(-1234, [])[0]!.reason).toContain('12,34')
    expect(run(0, [txn(-1)])).toEqual([])
  })

  it('60 pendentes respeitam o limite e terminam rápido', () => {
    const many = Array.from({ length: 60 }, () => txn(-100, '2026-09-20', 'PENDING'))
    const start = performance.now()
    const found = run(-300, many)
    expect(performance.now() - start).toBeLessThan(200)
    expect(found.filter((s) => s.kind === 'SAME_SIGN_PENDING_SUM').length).toBeLessThanOrEqual(10)
  })
})
