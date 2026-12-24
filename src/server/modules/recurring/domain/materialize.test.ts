import { describe, expect, it } from 'vitest'
import { todayInZone, addDays, diffDays, isIsoDate } from './dates'
import {
  occurrenceDateOf,
  occurrenceKeyFor,
  planMaterialization,
  seriesOccurrences,
} from './materialize'

const series = {
  rrule: 'FREQ=DAILY',
  dtstart: '2026-01-01',
  until: null,
  materializedUntil: '2026-10-01',
  isActive: true,
}
const today = '2026-10-05'

describe('planMaterialization', () => {
  it('vai de materializedUntil + 1 até hoje + 90 (atravessa o ano)', () => {
    const plan = planMaterialization(series, { today })
    expect(plan.dates[0]).toBe('2026-10-02')
    expect(plan.dates.at(-1)).toBe('2027-01-03')
    expect(plan.materializedUntil).toBe('2027-01-03')
  })

  it('segunda chamada é vazia', () => {
    const first = planMaterialization(series, { today })
    const second = planMaterialization(
      { ...series, materializedUntil: first.materializedUntil },
      { today },
    )
    expect(second.dates).toEqual([])
    expect(second.materializedUntil).toBe('2027-01-03')
  })

  it('não passa do until; sem materializedUntil começa no dtstart', () => {
    const plan = planMaterialization(
      { ...series, materializedUntil: null, dtstart: '2026-10-05', until: '2026-10-07' },
      { today },
    )
    expect(plan.dates).toEqual(['2026-10-05', '2026-10-06', '2026-10-07'])
  })

  it('inativa não materializa', () => {
    expect(planMaterialization({ ...series, isActive: false }, { today }).dates).toEqual([])
  })

  it('série no dia 31 salva sem BYSETPOS também não pula mês (RN-04)', () => {
    expect(
      seriesOccurrences(
        { rrule: 'FREQ=MONTHLY;BYMONTHDAY=31', dtstart: '2026-01-31' },
        '2026-01-01',
        '2026-04-30',
      ),
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
    expect(
      seriesOccurrences({ rrule: 'FREQ=DAILY', dtstart: '2026-01-01' }, '2026-02-02', '2026-02-01'),
    ).toEqual([])
  })

  it('chaves de ocorrência', () => {
    const key = occurrenceKeyFor('s1', '2026-10-05')
    expect(key).toBe('s1:2026-10-05')
    expect(occurrenceDateOf('s1', key)).toBe('2026-10-05')
    expect(occurrenceDateOf('s2', key)).toBeNull()
    expect(occurrenceDateOf('s1', null)).toBeNull()
  })
})

describe('datas', () => {
  it('hoje sai do fuso de negócio, não do UTC', () => {
    expect(todayInZone(new Date('2027-01-01T02:00:00.000Z'))).toBe('2026-12-31')
  })

  it('aritmética de calendário e validação', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(diffDays('2028-02-28', '2028-03-01')).toBe(2)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('26-1-1')).toBe(false)
    expect(() => addDays('x', 1)).toThrow('Data inválida')
  })
})
