import { describe, expect, it, vi } from 'vitest'

import { blockIllegibleMoney, isIllegibleMoney } from './field'

describe('campo de valor ilegível', () => {
  it('vazio não é erro; texto que não é valor em reais é', () => {
    for (const text of ['', '1.250,00', '12.50', ',5']) expect(isIllegibleMoney(text)).toBe(false)
    for (const text of ['.', '1,234.56', '12,50,', '1,505', '1.5000']) {
      expect(isIllegibleMoney(text)).toBe(true)
    }
  })

  it('barra o envio e leva o foco ao campo marcado', () => {
    const focus = vi.fn()
    const root = { querySelector: vi.fn(() => ({ focus })) } as unknown as ParentNode
    expect(blockIllegibleMoney(root)).toBe(true)
    expect(root.querySelector).toHaveBeenCalledWith('input[data-illegible]')
    expect(focus).toHaveBeenCalledOnce()
  })

  it('sem campo marcado, o envio segue', () => {
    expect(blockIllegibleMoney({ querySelector: () => null } as unknown as ParentNode)).toBe(false)
    expect(blockIllegibleMoney(null)).toBe(false)
  })
})
