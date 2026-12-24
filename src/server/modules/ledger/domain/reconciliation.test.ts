import { describe, expect, it } from 'vitest'

import {
  assertBankBalance,
  assertNotBeforeLast,
  assertNotFuture,
  businessToday,
  comparableBalance,
  computeDifference,
  countsInComparison,
  excludedFromComparison,
  reconciliationKey,
} from './reconciliation'

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const now = day('2026-10-05')

describe('saldo comparável', () => {
  const sums = { cleared: -1000, pending: -300, planned: -50 }

  it('cartão soma compensado, pendente e previsto até a data', () => {
    expect(comparableBalance('CREDIT_CARD', sums)).toBe(-1350)
    expect(excludedFromComparison('CREDIT_CARD', sums)).toBe(0)
    expect(countsInComparison('CREDIT_CARD', 'PENDING')).toBe(true)
  })

  it.each(['CHECKING', 'SAVINGS', 'BUSINESS'] as const)('%s: só o compensado', (type) => {
    expect(comparableBalance(type, sums)).toBe(-1000)
    expect(excludedFromComparison(type, sums)).toBe(-350)
    expect(countsInComparison(type, 'PENDING')).toBe(false)
    expect(countsInComparison(type, 'RECONCILED')).toBe(true)
  })
})

describe('computeDifference', () => {
  it('positivo, negativo e zero (sem -0)', () => {
    expect(computeDifference(100000, 90000)).toBe(10000)
    expect(computeDifference(-5000, 1000)).toBe(-6000)
    expect(Object.is(computeDifference(0, 0), 0)).toBe(true)
  })
})

describe('datas', () => {
  it('hoje e passado valem; futuro não', () => {
    expect(() => assertNotFuture(day('2026-10-05'), now)).not.toThrow()
    expect(() => assertNotFuture(day('2026-09-01'), now)).not.toThrow()
    expect(() => assertNotFuture(day('2026-10-06'), now)).toThrowError(
      expect.objectContaining({ code: 'RECON_DATE_IN_FUTURE' }),
    )
  })

  it('"hoje" é o de São Paulo, não o UTC', () => {
    const lateNight = new Date('2026-10-06T01:00:00.000Z')
    expect(businessToday(lateNight)).toBe('2026-10-05')
    expect(() => assertNotFuture(day('2026-10-06'), lateNight)).toThrow()
  })

  it('anterior à última é recusada; igual e posterior valem', () => {
    const last = day('2026-10-01')
    expect(() => assertNotBeforeLast(day('2026-09-30'), last)).toThrowError(
      expect.objectContaining({ code: 'RECON_DATE_BEFORE_LAST' }),
    )
    expect(() => assertNotBeforeLast(last, last)).not.toThrow()
    expect(() => assertNotBeforeLast(day('2026-10-02'), last)).not.toThrow()
    expect(() => assertNotBeforeLast(day('2020-01-01'), null)).not.toThrow()
  })
})

describe('saldo informado e chave', () => {
  it('exige inteiro dentro da faixa', () => {
    expect(() => assertBankBalance(-100000)).not.toThrow()
    expect(() => assertBankBalance(0)).not.toThrow()
    expect(() => assertBankBalance(10.5)).toThrow()
    expect(() => assertBankBalance(3_000_000_000)).toThrow()
  })

  it('uma chave por conta e data', () => {
    expect(reconciliationKey('acc-a', day('2026-10-01'))).toBe('reconciliation:acc-a:2026-10-01')
  })
})
