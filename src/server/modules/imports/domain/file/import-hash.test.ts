import { describe, expect, it } from 'vitest'

import { normalizeForHash, rowExternalIds } from './import-hash'
import { calendarDate, type ParsedRow } from './types'

const row = (day: number, description = 'UBER TRIP', amountCents = -4290): ParsedRow => ({
  date: calendarDate(2026, 9, day)!,
  amountCents,
  description,
})

describe('normalizeForHash (golden: não alterar)', () => {
  it('maiúsculas, sem acentos e sem pontuação', () => {
    expect(normalizeForHash('Uber *Trip São Paulo')).toBe('UBER TRIP SAO PAULO')
    expect(normalizeForHash('  PIX: loja_12 -- ok  ')).toBe('PIX LOJA 12 OK')
  })

  it('mantém dígitos e corta em 40 caracteres', () => {
    expect(normalizeForHash('LOJA 12')).not.toBe(normalizeForHash('LOJA 21'))
    expect(normalizeForHash('A'.repeat(60))).toBe('A'.repeat(40))
  })
})

describe('rowExternalIds', () => {
  it('gera o literal esperado', () => {
    expect(rowExternalIds([row(12)])).toEqual(['2026-09-12:-4290:UBER TRIP:1'])
  })

  it('numera linhas idênticas e reinicia em outra data', () => {
    expect(rowExternalIds([row(12), row(12), row(13), row(12)])).toEqual([
      '2026-09-12:-4290:UBER TRIP:1',
      '2026-09-12:-4290:UBER TRIP:2',
      '2026-09-13:-4290:UBER TRIP:1',
      '2026-09-12:-4290:UBER TRIP:3',
    ])
  })
})
