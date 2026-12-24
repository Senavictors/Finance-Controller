import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { MIN_ACTION_TOAST_MS, resolveToastDuration } from './toast'

const action = { label: 'Desfazer', onPress: () => {} }

describe('duração do toast', () => {
  it('com ação dura ao menos 10 s', () => {
    expect(resolveToastDuration({ action })).toBe(10_000)
    expect(resolveToastDuration({ action, duration: 6000 })).toBe(10_000)
    expect(resolveToastDuration({ action, duration: 20_000 })).toBe(20_000)
    expect(resolveToastDuration({ action, duration: null })).toBeNull()
  })

  it('sem ação mantém o padrão; erro não some sozinho', () => {
    expect(resolveToastDuration({})).toBe(5000)
    expect(resolveToastDuration({ tone: 'error' })).toBeNull()
  })

  it('o mínimo é o token --fc-dur-toast-undo', () => {
    const tokens = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8')
    expect(tokens).toContain(`--fc-dur-toast-undo: ${MIN_ACTION_TOAST_MS}ms;`)
  })
})
