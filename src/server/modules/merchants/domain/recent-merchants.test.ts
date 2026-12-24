import { describe, expect, it } from 'vitest'

import { selectRecentMerchants, type RecentMerchantSource } from './recent-merchants'

const TODAY = '2026-12-23'

function source(
  key: string,
  dates: string[],
  patch: Partial<RecentMerchantSource> = {},
): RecentMerchantSource {
  return {
    key,
    name: key,
    defaultCategoryId: null,
    history: dates.map((date, index) => ({
      categoryId: 'c1',
      accountId: 'a1',
      date,
      kind: 'EXPENSE',
      isRefund: false,
      amountCents: -(1000 + index),
    })),
    ...patch,
  }
}

describe('selectRecentMerchants (RN-10)', () => {
  it('ordena por frequência, depois recência e chave; corta em 8', () => {
    const sources = [
      source('uma-vez-nova', ['2026-12-22']),
      source('duas', ['2026-12-10', '2026-12-09']),
      source('uma-vez-velha', ['2026-12-01']),
      ...['h', 'g', 'f', 'e', 'd', 'c'].map((key) => source(key, ['2026-11-01'])),
    ]
    const result = selectRecentMerchants(sources, TODAY)
    expect(result.map((item) => item.key)).toEqual([
      'duas',
      'uma-vez-nova',
      'uma-vez-velha',
      'c',
      'd',
      'e',
      'f',
      'g',
    ])
  })

  it('último valor em módulo, categoria padrão vence, fora de 60 dias some', () => {
    const [first, ...rest] = selectRecentMerchants(
      [
        source('a', ['2026-12-20', '2026-12-10'], { defaultCategoryId: 'def' }),
        source('velho', ['2026-10-23']),
      ],
      TODAY,
    )
    expect(rest).toEqual([])
    expect(first).toEqual({
      key: 'a',
      name: 'a',
      categoryId: 'def',
      accountId: 'a1',
      lastAmountCents: 1000,
      count: 2,
      lastUsedAt: '2026-12-20',
    })
  })

  it('sem categoria nem conta utilizável devolve nulos', () => {
    const base = source('a', ['2026-12-20'])
    base.history[0] = { ...base.history[0]!, categoryId: null, accountArchived: true }
    expect(selectRecentMerchants([base], TODAY)[0]).toMatchObject({
      categoryId: null,
      accountId: null,
    })
  })
})
