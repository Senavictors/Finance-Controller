import { describe, expect, it } from 'vitest'

import {
  FileImportError,
  calendarDate,
  cleanDescription,
  isFileImportError,
  parseSignedCents,
} from './types'

describe('parseSignedCents', () => {
  it.each([
    ['1.234,56', 123456],
    ['-42,90', -4290],
    ['R$ 42,90', 4290],
    ['(42,90)', -4290],
    ['42.90', 4290],
    ['1,234.56', 123456],
    ['+ 10,00', 1000],
    ['10', 1000],
    ['-1.234,56', -123456],
    ['1.234.567', 123456700],
    ['42,90-', -4290],
    ['10,5', 1050],
  ])('%s', (raw, cents) => {
    expect(parseSignedCents(raw)).toBe(cents)
  })

  it.each(['abc', '', '  ', '1,2,3', '12.34.56', '1234.567'])('%j não é valor', (raw) => {
    expect(parseSignedCents(raw)).toBeNull()
  })

  it('respeita o separador decimal forçado', () => {
    expect(parseSignedCents('1.234', ',')).toBe(123400)
    expect(parseSignedCents('1,234', '.')).toBe(123400)
    expect(parseSignedCents('1234,5', ',')).toBe(123450)
  })

  it('não multiplica por 100 quando o decimal forçado contradiz o texto', () => {
    expect(parseSignedCents('42.90', ',')).toBeNull()
    expect(parseSignedCents('42,90', '.')).toBeNull()
    expect(parseSignedCents('1.234.56', '.')).toBeNull()
  })
})

describe('calendarDate', () => {
  it('devolve meio-dia UTC e recusa datas inexistentes', () => {
    expect(calendarDate(2026, 9, 12)?.toISOString()).toBe('2026-09-12T12:00:00.000Z')
    expect(calendarDate(2026, 2, 31)).toBeNull()
    expect(calendarDate(2026, 13, 1)).toBeNull()
    expect(calendarDate(2026, 1.5, 1)).toBeNull()
  })
})

describe('cleanDescription', () => {
  it('tira controle, colapsa espaços e corta em 200', () => {
    expect(cleanDescription('  MERCADO\u0000\t  EXEMPLO\n ')).toBe('MERCADO EXEMPLO')
    expect(cleanDescription('A'.repeat(300))).toHaveLength(200)
  })
})

describe('FileImportError', () => {
  it('é reconhecido pelo guard e carrega o código', () => {
    const error = new FileImportError('NO_ROWS', 'Sem linhas.')
    expect(isFileImportError(error)).toBe(true)
    expect(error.code).toBe('NO_ROWS')
    expect(isFileImportError(new Error('x'))).toBe(false)
  })
})

describe('parseSignedCents com zero', () => {
  it('não devolve zero negativo', () => {
    expect(Object.is(parseSignedCents('-0,00'), 0)).toBe(true)
  })
})
