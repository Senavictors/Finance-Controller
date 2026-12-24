import { describe, expect, it } from 'vitest'
import {
  InvalidRRuleError,
  buildMonthlyRRule,
  clampShortMonths,
  expandRRule,
  parseRRule,
} from './rrule'

const expand = (rrule: string, dtstart: string, from: string, to: string, until?: string) =>
  expandRRule({ rrule, dtstart, until }, from, to)

describe('expandRRule: tabela da task', () => {
  it('mensal no dia 5', () => {
    expect(expand('FREQ=MONTHLY;BYMONTHDAY=5', '2026-01-05', '2026-10-01', '2026-12-31')).toEqual([
      '2026-10-05',
      '2026-11-05',
      '2026-12-05',
    ])
  })

  it('último dia do mês', () => {
    expect(expand('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-01-31', '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
  })

  it('dia 31 cai no último dia dos meses curtos (CA-02)', () => {
    expect(expand(buildMonthlyRRule(31), '2026-01-31', '2026-01-01', '2026-06-30')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
      '2026-06-30',
    ])
  })

  it('dia 30 em ano bissexto e não bissexto', () => {
    expect(expand(buildMonthlyRRule(30), '2028-01-30', '2028-01-01', '2028-03-31')).toEqual([
      '2028-01-30',
      '2028-02-29',
      '2028-03-30',
    ])
    expect(expand(buildMonthlyRRule(30), '2026-01-30', '2026-01-01', '2026-03-31')).toEqual([
      '2026-01-30',
      '2026-02-28',
      '2026-03-30',
    ])
  })

  it('dia 29', () => {
    expect(expand(buildMonthlyRRule(29), '2026-01-29', '2026-01-01', '2026-03-31')).toEqual([
      '2026-01-29',
      '2026-02-28',
      '2026-03-29',
    ])
  })

  it('semanal com BYDAY', () => {
    expect(expand('FREQ=WEEKLY;BYDAY=MO,WE', '2026-10-05', '2026-10-05', '2026-10-14')).toEqual([
      '2026-10-05',
      '2026-10-07',
      '2026-10-12',
      '2026-10-14',
    ])
  })

  it('anual', () => {
    expect(
      expand('FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=10', '2025-03-10', '2026-01-01', '2026-12-31'),
    ).toEqual(['2026-03-10'])
  })

  it('INTERVAL', () => {
    expect(
      expand('FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15', '2026-01-15', '2026-01-01', '2026-06-30'),
    ).toEqual(['2026-01-15', '2026-03-15', '2026-05-15'])
  })

  it('COUNT conta a partir do dtstart, mesmo com janela deslocada', () => {
    const rule = 'FREQ=MONTHLY;BYMONTHDAY=10;COUNT=3'
    expect(expand(rule, '2026-01-10', '2026-01-01', '2026-12-31')).toHaveLength(3)
    expect(expand(rule, '2026-01-10', '2026-03-01', '2026-12-31')).toEqual(['2026-03-10'])
    expect(expand(rule, '2026-01-10', '2026-05-01', '2026-12-31')).toEqual([])
  })

  it('UNTIL e until da série são inclusivos', () => {
    expect(
      expand('FREQ=MONTHLY;BYMONTHDAY=31;UNTIL=20260331', '2026-01-31', '2026-01-01', '2026-12-31'),
    ).toEqual(['2026-01-31', '2026-03-31'])
    expect(
      expand('FREQ=DAILY;UNTIL=20260103T235959Z', '2026-01-01', '2026-01-01', '2026-02-01'),
    ).toEqual(['2026-01-01', '2026-01-02', '2026-01-03'])
    expect(expand('FREQ=DAILY', '2026-01-01', '2026-01-01', '2026-02-01', '2026-01-02')).toEqual([
      '2026-01-01',
      '2026-01-02',
    ])
  })

  it('dtstart no futuro: vazio', () => {
    expect(expand('FREQ=MONTHLY;BYMONTHDAY=1', '2027-01-01', '2026-01-01', '2026-12-31')).toEqual(
      [],
    )
  })

  it('virada de ano', () => {
    expect(expand(buildMonthlyRRule(31), '2026-01-31', '2026-12-01', '2027-02-28')).toEqual([
      '2026-12-31',
      '2027-01-31',
      '2027-02-28',
    ])
  })
})

describe('expandRRule: demais partes do subset', () => {
  it('BYMONTHDAY=31 literal segue a RFC (pula meses curtos)', () => {
    expect(expand('FREQ=MONTHLY;BYMONTHDAY=31', '2026-01-31', '2026-01-01', '2026-04-30')).toEqual([
      '2026-01-31',
      '2026-03-31',
    ])
  })

  it('mensal e anual sem BY usam o dia do dtstart', () => {
    expect(expand('FREQ=MONTHLY', '2026-01-10', '2026-01-01', '2026-02-28')).toEqual([
      '2026-01-10',
      '2026-02-10',
    ])
    expect(expand('FREQ=YEARLY', '2026-05-02', '2026-01-01', '2027-12-31')).toEqual([
      '2026-05-02',
      '2027-05-02',
    ])
  })

  it('semanal sem BYDAY, com intervalo', () => {
    expect(expand('FREQ=WEEKLY;INTERVAL=2', '2026-10-06', '2026-10-01', '2026-11-05')).toEqual([
      '2026-10-06',
      '2026-10-20',
      '2026-11-03',
    ])
  })

  it('BYSETPOS: último dia útil da semana no mês e primeira segunda', () => {
    expect(
      expand(
        'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
        '2026-01-01',
        '2026-01-01',
        '2026-02-28',
      ),
    ).toEqual(['2026-01-30', '2026-02-27'])
    expect(
      expand('FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1', '2026-10-01', '2026-10-01', '2026-11-30'),
    ).toEqual(['2026-10-05', '2026-11-02'])
  })

  it('BYMONTH filtra; YEARLY com BYDAY cobre o ano', () => {
    expect(
      expand('FREQ=DAILY;BYMONTH=2;BYMONTHDAY=1', '2026-01-01', '2026-01-01', '2027-12-31'),
    ).toEqual(['2026-02-01', '2027-02-01'])
    expect(
      expand('FREQ=YEARLY;BYDAY=FR;BYSETPOS=-1', '2026-01-01', '2026-01-01', '2026-12-31'),
    ).toEqual(['2026-12-25'])
    expect(expand('FREQ=YEARLY;BYMONTHDAY=1', '2026-11-01', '2026-11-01', '2027-01-31')).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
    ])
  })

  it('prefixo RRULE: e minúsculas', () => {
    expect(parseRRule('rrule:freq=daily;').freq).toBe('DAILY')
  })

  it.each([
    '',
    'FREQ=FOO',
    'INTERVAL=2',
    'FREQ=MONTHLY;FREQ=DAILY',
    'FREQ=MONTHLY;BYMONTHDAY',
    'FREQ=MONTHLY;BYMONTHDAY=0',
    'FREQ=MONTHLY;BYMONTHDAY=32',
    'FREQ=MONTHLY;BYMONTHDAY=x',
    'FREQ=MONTHLY;INTERVAL=0',
    'FREQ=WEEKLY;BYDAY=1MO',
    'FREQ=WEEKLY;BYMONTHDAY=1',
    'FREQ=YEARLY;BYMONTH=13',
    'FREQ=MONTHLY;BYSETPOS=-1',
    'FREQ=DAILY;COUNT=1;UNTIL=20260101',
    'FREQ=DAILY;UNTIL=20260230',
    'FREQ=DAILY;WKST=SU',
    'FREQ=HOURLY',
  ])('rejeita %j', (rule) => {
    expect(() => parseRRule(rule)).toThrow(InvalidRRuleError)
  })
})

describe('buildMonthlyRRule e clampShortMonths', () => {
  it('gera as formas da task', () => {
    expect(buildMonthlyRRule('LAST')).toBe('FREQ=MONTHLY;BYMONTHDAY=-1')
    expect(buildMonthlyRRule(28)).toBe('FREQ=MONTHLY;BYMONTHDAY=28')
    expect(buildMonthlyRRule(29)).toBe('FREQ=MONTHLY;BYMONTHDAY=28,29;BYSETPOS=-1')
    expect(buildMonthlyRRule(31)).toBe('FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1')
    for (const day of [0, 32, 1.5]) expect(() => buildMonthlyRRule(day)).toThrow(InvalidRRuleError)
  })

  it('reescreve dia 29-31 explícito ou implícito', () => {
    expect(clampShortMonths('FREQ=MONTHLY;BYMONTHDAY=31', '2026-01-31')).toBe(buildMonthlyRRule(31))
    expect(clampShortMonths('FREQ=MONTHLY', '2026-01-30')).toBe(buildMonthlyRRule(30))
    expect(clampShortMonths('FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=31;COUNT=4', '2026-01-31')).toBe(
      'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=28,29,30,31;BYSETPOS=-1;COUNT=4',
    )
    expect(clampShortMonths('FREQ=YEARLY', '2028-02-29')).toBe(
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1',
    )
    expect(
      clampShortMonths('FREQ=MONTHLY;BYMONTH=1,2;BYMONTHDAY=30;UNTIL=20261231', '2026-01-30'),
    ).toBe('FREQ=MONTHLY;BYMONTH=1,2;BYMONTHDAY=28,29,30;BYSETPOS=-1;UNTIL=20261231')
  })

  it.each([
    ['FREQ=MONTHLY;BYMONTHDAY=5', '2026-01-05'],
    ['FREQ=MONTHLY;BYMONTHDAY=-1', '2026-01-31'],
    ['FREQ=DAILY', '2026-01-31'],
    ['FREQ=WEEKLY', '2026-01-31'],
    ['FREQ=YEARLY;BYMONTHDAY=31', '2026-01-31'],
    ['FREQ=MONTHLY;BYDAY=MO', '2026-01-31'],
  ])('não mexe em %s', (rule, dtstart) => {
    expect(clampShortMonths(rule, dtstart)).toBe(rule)
  })
})
