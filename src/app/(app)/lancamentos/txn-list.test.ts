import { describe, expect, it } from 'vitest'

import type { TxnLine } from '@/server/modules/reports'

import { filterLines, groupByDay } from './txn-list'

const line = (over: Partial<TxnLine>): TxnLine => ({
  id: 'l',
  date: '2030-01-10',
  description: 'Padaria São João',
  amount: -1000,
  category: 'Alimentação fora',
  colorKey: null,
  icon: null,
  account: 'Conta Teste',
  status: 'CLEARED',
  ...over,
})

const lines = [
  line({ id: 'a' }),
  line({ id: 'b', amount: 500000, income: true, description: 'Salário', category: 'Salário' }),
  line({ id: 'c', date: '2030-01-09', status: 'PLANNED', description: 'Assinatura' }),
]

describe('filterLines', () => {
  it('filtra por sentido e por situação', () => {
    expect(filterLines(lines, 'out', '').map((item) => item.id)).toEqual(['a', 'c'])
    expect(filterLines(lines, 'income', '').map((item) => item.id)).toEqual(['b'])
    expect(filterLines(lines, 'open', '').map((item) => item.id)).toEqual(['c'])
  })

  it('busca sem acento nem caixa em descrição, categoria e conta', () => {
    expect(filterLines(lines, 'all', 'sao joao').map((item) => item.id)).toEqual(['a'])
    expect(filterLines(lines, 'all', 'ALIMENTACAO').map((item) => item.id)).toEqual(['a', 'c'])
    expect(filterLines(lines, 'all', 'conta teste')).toHaveLength(3)
    expect(filterLines(lines, 'all', 'nada')).toEqual([])
  })
})

describe('groupByDay', () => {
  it('agrupa dias consecutivos e soma o dia', () => {
    expect(groupByDay(lines).map((group) => [group.date, group.total, group.lines.length])).toEqual(
      [
        ['2030-01-10', 499000, 2],
        ['2030-01-09', -1000, 1],
      ],
    )
  })
})
