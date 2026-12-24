import { describe, expect, it } from 'vitest'

import { resolveDate } from './dates'

describe('resolveDate', () => {
  it('devolve null para o que não é data', () => {
    expect(resolveDate('quando', '2026-10-05')).toBeNull()
    expect(resolveDate('constructor', '2026-10-05')).toBeNull()
  })

  it.each(['2026-02-30', '05/10/2026', ''])('devolve null com hoje "%s"', (today) => {
    expect(resolveDate('ontem', today)).toBeNull()
  })

  it('volta uma semana inteira no próprio dia da semana', () => {
    expect(resolveDate('segunda', '2026-10-05')).toBe('2026-09-28')
  })
})
