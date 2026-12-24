import { describe, expect, it } from 'vitest'
import { calendarDayInZone, cyclePosition, daysBetween, resolveCycle } from './cycle'

const income = (payDay: number) => ({ mode: 'INCOME_CYCLE' as const, payDay })

describe('resolveCycle: ciclo de renda', () => {
  it('no dia do pagamento começa o ciclo novo', () => {
    expect(resolveCycle('2026-10-05', income(5))).toEqual({
      start: '2026-10-05',
      end: '2026-11-04',
      dayIndex: 1,
      daysInCycle: 31,
      daysRemaining: 31,
    })
  })

  it('na véspera do pagamento é o último dia do ciclo anterior', () => {
    expect(resolveCycle('2026-10-04', income(5))).toEqual({
      start: '2026-09-05',
      end: '2026-10-04',
      dayIndex: 30,
      daysInCycle: 30,
      daysRemaining: 1,
    })
  })

  it('payDay 31 cai no último dia dos meses curtos', () => {
    expect(resolveCycle('2026-02-10', income(31))).toMatchObject({
      start: '2026-01-31',
      end: '2026-02-27',
      daysInCycle: 28,
    })
    expect(resolveCycle('2026-02-28', income(31))).toMatchObject({
      start: '2026-02-28',
      end: '2026-03-30',
      dayIndex: 1,
    })
  })

  it('payDay 29 e 30 em fevereiro bissexto e não bissexto', () => {
    expect(resolveCycle('2028-02-29', income(30))).toMatchObject({
      start: '2028-02-29',
      end: '2028-03-29',
    })
    expect(resolveCycle('2027-02-27', income(29))).toMatchObject({
      start: '2027-01-29',
      end: '2027-02-27',
    })
  })

  it('atravessa a virada de ano nos dois sentidos', () => {
    expect(resolveCycle('2027-01-03', income(10))).toMatchObject({
      start: '2026-12-10',
      end: '2027-01-09',
      daysRemaining: 7,
    })
    expect(resolveCycle('2026-12-20', income(10))).toMatchObject({
      start: '2026-12-10',
      end: '2027-01-09',
    })
  })

  it('exige payDay válido', () => {
    for (const payDay of [null, undefined, 0, 32, 1.5]) {
      expect(() => resolveCycle('2026-10-05', { mode: 'INCOME_CYCLE', payDay })).toThrow(
        /dia do pagamento/,
      )
    }
  })
})

describe('resolveCycle: mês calendário', () => {
  it('cobre o mês inteiro, inclusive fevereiro bissexto', () => {
    expect(resolveCycle('2028-02-10', { mode: 'CALENDAR_MONTH' })).toEqual({
      start: '2028-02-01',
      end: '2028-02-29',
      dayIndex: 10,
      daysInCycle: 29,
      daysRemaining: 20,
    })
  })

  it('ignora payDay e fecha dezembro no dia 31', () => {
    expect(resolveCycle('2026-12-31', { mode: 'CALENDAR_MONTH', payDay: 5 })).toMatchObject({
      start: '2026-12-01',
      end: '2026-12-31',
      daysRemaining: 1,
    })
  })

  it('rejeita data inexistente ou fora do formato', () => {
    for (const today of ['2026-02-30', '05/10/2026', '2026-13-01', '']) {
      expect(() => resolveCycle(today, { mode: 'CALENDAR_MONTH' })).toThrow(/Data inválida/)
    }
  })
})

describe('utilitários do ciclo', () => {
  it('limita a posição às bordas e mantém ao menos 1 dia restante', () => {
    const window = { start: '2026-10-01', end: '2026-10-31' }
    expect(cyclePosition('2026-09-20', window).dayIndex).toBe(1)
    expect(cyclePosition('2026-11-05', window)).toMatchObject({ dayIndex: 31, daysRemaining: 1 })
  })

  it('rejeita janela invertida', () => {
    expect(() => cyclePosition('2026-10-01', { start: '2026-10-10', end: '2026-10-01' })).toThrow(
      /anterior/,
    )
  })

  it('conta dias entre datas', () => {
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
  })

  it('usa o dia de São Paulo, não o de UTC', () => {
    expect(calendarDayInZone(new Date('2027-01-01T02:00:00.000Z'))).toBe('2026-12-31')
    expect(calendarDayInZone(new Date('2027-01-01T02:00:00.000Z'), 'UTC')).toBe('2027-01-01')
  })
})
