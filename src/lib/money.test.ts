import { describe, expect, it } from 'vitest'
import {
  formatCentsToEditInput,
  formatCentsToBrlInput,
  formatCentsToInput,
  maxValueMessage,
  acceptMoneyTyping,
  parseBrlToCents,
} from './money'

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

  // Entradas da revisão da FC2-EX-30 e as decididas na FC2-EX-33.
  it.each<[string, number | null]>([
    ['1,234.56', null],
    ['12,50,', null],
    ['.', null],
    ['3x 100', null],
    ['-12,50', null],
    ['1,505', null],
    ['1,234', null],
    ['1.5000', null],
    ['1.234.5', null],
    ['12.34.567,00', null],
    ['1.2500,00', null],
    ['1234.567', null],
    ['0.500', null],
    ['1.234.567,89', 123_456_789],
    ['12345678,91', 1_234_567_891],
    ['1.250', 125_000],
    ['1.250,00', 125_000],
    ['12.50', 1_250],
    ['1.5', 150],
    [',5', 50],
    ['12,', 1_200],
    ['R$ 42,90', 4_290],
    ['0,01', 1],
    ['1.25', 125],
    ['0,5', 50],
    ['0.5', 50],
    ['00,50', 50],
    ['1.000.000', 100_000_000],
    ['01.250,00', null],
    ['1250,00', 125_000],
    ['12500,00', 1_250_000],
    ['1250', 125_000],
    [',', null],
    ['1,', 100],
    ['1.250.', null],
  ])('leitura de %s', (text, cents) => {
    expect(parseBrlToCents(text)).toBe(cents)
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

  it('edição: sem ponto de milhar, e a leitura devolve os mesmos centavos', () => {
    expect(formatCentsToEditInput(125_000)).toBe('1250,00')
    expect(formatCentsToEditInput(123_456_789)).toBe('1234567,89')
    expect(formatCentsToEditInput(1)).toBe('0,01')
    for (const cents of [0, 1, 10, 1_250, 125_000, 123_456_789, 2_000_000_000]) {
      expect(parseBrlToCents(formatCentsToEditInput(cents))).toBe(cents)
    }
    // acrescentar um dígito ao texto de edição continua legível
    expect(parseBrlToCents('12500,00')).toBe(1_250_000)
  })

  it('mensagem de teto', () => {
    expect(maxValueMessage(2_000_000_000)).toBe('Valor máximo: R$ 20.000.000,00')
  })
})
