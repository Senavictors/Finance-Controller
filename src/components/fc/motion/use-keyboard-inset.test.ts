import { describe, expect, it } from 'vitest'

import { keyboardInset } from './use-keyboard-inset'

const viewport = { height: 844, offsetTop: 0, scale: 1 }

describe('keyboardInset', () => {
  it('sem teclado (ou só a barra do navegador) não mexe no sheet', () => {
    expect(keyboardInset(844, viewport)).toBe('')
    expect(keyboardInset(844, { ...viewport, height: 760 })).toBe('')
  })

  it('teclado aberto: quanto cobre e quanto sobra', () => {
    expect(keyboardInset(844, { ...viewport, height: 508 })).toBe('336 508')
  })

  it('desconta a rolagem da área visível, sem ficar negativo', () => {
    expect(keyboardInset(844, { ...viewport, height: 508, offsetTop: 100 })).toBe('236 508')
    expect(keyboardInset(844, { ...viewport, height: 508, offsetTop: 400 })).toBe('0 508')
  })

  it('zoom de pinça não é teclado', () => {
    expect(keyboardInset(844, { height: 422, offsetTop: 0, scale: 2 })).toBe('')
  })
})
