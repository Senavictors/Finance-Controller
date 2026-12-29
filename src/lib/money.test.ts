import { describe, expect, it } from 'vitest'
import {
  formatCentsToBrlInput,
  formatCentsToInput,
  maxValueMessage,
  acceptMoneyTyping,
  parseBrlToCents,
  parseMoneyToCents,
} from './money'

describe('parseMoneyToCents', () => {
  it('returns 0 for null, undefined or empty string', () => {
    expect(parseMoneyToCents(null)).toBe(0)
    expect(parseMoneyToCents(undefined)).toBe(0)
    expect(parseMoneyToCents('')).toBe(0)
    expect(parseMoneyToCents('   ')).toBe(0)
  })

  it('converts decimal string with dot to cents', () => {
    expect(parseMoneyToCents('150.75')).toBe(15075)
    expect(parseMoneyToCents('0.01')).toBe(1)
    expect(parseMoneyToCents('10')).toBe(1000)
  })

  it('accepts decimal string with comma separator', () => {
    expect(parseMoneyToCents('150,75')).toBe(15075)
    expect(parseMoneyToCents('0,99')).toBe(99)
  })

  it('rounds sub-cent inputs to the nearest integer cent', () => {
    expect(parseMoneyToCents('1.234')).toBe(123)
    expect(parseMoneyToCents('1.236')).toBe(124)
  })

  it('clamps negative values to zero', () => {
    expect(parseMoneyToCents('-10')).toBe(0)
    expect(parseMoneyToCents('-0.01')).toBe(0)
  })

  it('returns 0 for non numeric input', () => {
    expect(parseMoneyToCents('abc')).toBe(0)
    expect(parseMoneyToCents('R$ ?')).toBe(0)
  })
})

describe('formatCentsToInput', () => {
  it('renders two decimal string suitable for an input field', () => {
    expect(formatCentsToInput(15075)).toBe('150.75')
    expect(formatCentsToInput(1)).toBe('0.01')
    expect(formatCentsToInput(0)).toBe('0.00')
  })

  it('returns empty string for nullish input', () => {
    expect(formatCentsToInput(null)).toBe('')
    expect(formatCentsToInput(undefined)).toBe('')
  })

  it('clamps negative cents to zero', () => {
    expect(formatCentsToInput(-500)).toBe('0.00')
  })
})

describe('campo de valor em pt-BR', () => {
  it('ida e volta com centavos, sem perder nenhum', () => {
    expect(formatCentsToBrlInput(123_456)).toBe('1.234,56')
    for (const cents of [1, 10, 99, 100, 123_456, 100_000_001, 2_000_000_000]) {
      expect(parseBrlToCents(formatCentsToBrlInput(cents))).toBe(cents)
    }
  })

  it('lê vírgula decimal, ponto de milhar e o ponto decimal do teclado', () => {
    expect(parseBrlToCents('1.250,00')).toBe(125_000)
    expect(parseBrlToCents('1250,5')).toBe(125_050)
    expect(parseBrlToCents('1.250')).toBe(125_000)
    expect(parseBrlToCents('12.50')).toBe(1_250)
    expect(parseBrlToCents('R$ 42,90')).toBe(4_290)
    expect(parseBrlToCents(',5')).toBe(50)
  })

  it('vazio ou ilegível é null', () => {
    for (const text of ['', '.', ',', '1,2,3', '1,234.56', 'abc', '-10']) {
      expect(parseBrlToCents(text)).toBeNull()
    }
  })

  it('digitação: aceita só dígitos, ponto e vírgula; lixo não vira número', () => {
    expect(acceptMoneyTyping('1.234,56')).toBe('1.234,56')
    expect(acceptMoneyTyping('R$ 12,00')).toBe('12,00')
    expect(acceptMoneyTyping('1\u202f234,56')).toBe('1234,56')
    expect(acceptMoneyTyping('')).toBe('')
    for (const text of ['3x 100', 'abc', '-12,50', '\u221212,50', '12e3', '10+5']) {
      expect(acceptMoneyTyping(text)).toBeNull()
    }
  })

  it('mensagem de teto', () => {
    expect(maxValueMessage(2_000_000_000)).toBe('Valor máximo: R$ 20.000.000,00')
  })
})
