import { describe, expect, it } from 'vitest'
import { purposeOf, withPurpose } from './purpose'

describe('purposeOf', () => {
  it.each([
    [['trabalho'], 'WORK'],
    [['Trabalho'], 'WORK'],
    [[' trabalho '], 'WORK'],
    [['pessoal'], 'PERSONAL'],
    [['lazer'], 'PERSONAL'],
    [['LAZER', 'pessoal'], 'PERSONAL'],
    [['pix', 'trabalho'], 'WORK'],
    [['trabalho', 'pessoal'], null],
    [['trabalho', 'lazer'], null],
    [['credito'], null],
    [[], null],
  ])('%j é %s', (tags, expected) => {
    expect(purposeOf(tags)).toBe(expected)
  })
})

describe('withPurpose', () => {
  it('grava só a escolhida e mantém as demais tags', () => {
    expect(withPurpose(['credito', ' Lazer', 'estorno', 'pix', 'PESSOAL'], 'WORK')).toEqual([
      'credito',
      'estorno',
      'pix',
      'trabalho',
    ])
    expect(withPurpose(['debito', 'trabalho'], 'PERSONAL')).toEqual(['debito', 'pessoal'])
  })

  it('null limpa a finalidade, inclusive quando há as duas', () => {
    expect(withPurpose(['trabalho', 'pix', 'pessoal'], null)).toEqual(['pix'])
  })
})
