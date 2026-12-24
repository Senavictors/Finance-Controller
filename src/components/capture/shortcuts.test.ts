import { describe, expect, it } from 'vitest'

import { shouldOpenCapture, type ShortcutEvent } from './shortcuts'

const press = (key: string, extra: Partial<ShortcutEvent> = {}): ShortcutEvent => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  target: { tagName: 'BODY' },
  ...extra,
})

describe('atalhos da captura', () => {
  it('"/" fora de campos abre', () => {
    expect(shouldOpenCapture(press('/'), false)).toBe(true)
    expect(shouldOpenCapture(press('/', { target: null }), false)).toBe(true)
  })

  it.each([
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'SELECT' },
    { tagName: 'DIV', isContentEditable: true },
  ])('"/" com foco em %o não abre', (target) => {
    expect(shouldOpenCapture(press('/', { target }), false)).toBe(false)
  })

  it('Cmd+K e Ctrl+K abrem, mesmo dentro de um campo', () => {
    const target = { tagName: 'INPUT' }
    expect(shouldOpenCapture(press('k', { metaKey: true }), false)).toBe(true)
    expect(shouldOpenCapture(press('K', { ctrlKey: true, target }), false)).toBe(true)
  })

  it('não reabre com a sheet aberta', () => {
    expect(shouldOpenCapture(press('/'), true)).toBe(false)
    expect(shouldOpenCapture(press('k', { metaKey: true }), true)).toBe(false)
  })

  it('ignora outras teclas e combinações', () => {
    expect(shouldOpenCapture(press('k'), false)).toBe(false)
    expect(shouldOpenCapture(press('/', { ctrlKey: true }), false)).toBe(false)
    expect(shouldOpenCapture(press('k', { ctrlKey: true, shiftKey: true }), false)).toBe(false)
    expect(shouldOpenCapture(press('/', { altKey: true }), false)).toBe(false)
    expect(shouldOpenCapture(press('/', { repeat: true }), false)).toBe(false)
    expect(shouldOpenCapture(press('/', { defaultPrevented: true }), false)).toBe(false)
  })
})
