import { describe, expect, it } from 'vitest'
import { categoryBuckets, watchlistsFromLines, type BucketLine } from './buckets'
import { toFlexTx, type BudgetLedgerRow } from './ledger-rows'

const categories = [
  { id: 'moradia', parentId: null },
  { id: 'energia', parentId: 'moradia' },
  { id: 'moveis', parentId: 'moradia' },
  { id: 'mercado', parentId: null },
  { id: 'padaria', parentId: 'mercado' },
  { id: 'loop-a', parentId: 'loop-b' },
  { id: 'loop-b', parentId: 'loop-a' },
]

const line = (
  bucket: BucketLine['bucket'],
  categoryId: string | null,
  plannedCents = 1_000,
): BucketLine => ({ bucket, categoryId, plannedCents })

describe('categoryBuckets', () => {
  it('herda o balde do ancestral mais próximo; o resto é FLEX', () => {
    const buckets = categoryBuckets(categories, [
      line('FIXED', 'moradia'),
      line('FLEX', 'moveis'),
      line('NON_MONTHLY', 'mercado'),
      line('FIXED', null),
    ])
    expect(Object.fromEntries(buckets)).toEqual({
      moradia: 'FIXED',
      energia: 'FIXED',
      moveis: 'FLEX',
      mercado: 'NON_MONTHLY',
      padaria: 'NON_MONTHLY',
      'loop-a': 'FLEX',
      'loop-b': 'FLEX',
    })
  })
})

describe('watchlistsFromLines', () => {
  it('só linhas FLEX com categoria e valor; soma as subcategorias', () => {
    expect(
      watchlistsFromLines(categories, [
        line('FLEX', 'mercado', 20_000),
        line('FLEX', 'moradia', 0),
        line('FLEX', null, 5_000),
        line('FIXED', 'energia', 5_000),
      ]),
    ).toEqual([
      { categoryId: 'mercado', limitCents: 20_000, memberCategoryIds: ['mercado', 'padaria'] },
    ])
  })
})

describe('toFlexTx', () => {
  const row: BudgetLedgerRow = {
    id: 't1',
    date: '2026-10-02',
    amount: -1_500,
    categoryId: 'mercado',
    kind: 'EXPENSE',
    status: 'CLEARED',
    excludeFromBudget: false,
    refundOf: null,
  }

  it('saída do ledger vira gasto positivo', () => {
    expect(toFlexTx(row)).toMatchObject({ amountCents: 1_500, kind: 'EXPENSE' })
  })

  it('estorno de despesa vira despesa negativa', () => {
    const refund = toFlexTx({
      ...row,
      kind: 'INCOME',
      amount: 500,
      refundOf: { kind: 'EXPENSE', excludeFromBudget: false },
    })
    expect(refund).toMatchObject({ kind: 'EXPENSE', amountCents: -500 })
  })

  it('estorno de despesa excluída do orçamento também fica de fora', () => {
    const refund = toFlexTx({
      ...row,
      kind: 'INCOME',
      amount: 500,
      refundOf: { kind: 'EXPENSE', excludeFromBudget: true },
    })
    expect(refund.excludeFromBudget).toBe(true)
  })

  it('entrada comum e estorno de tarifa seguem como INCOME', () => {
    expect(toFlexTx({ ...row, kind: 'INCOME', amount: 500 }).kind).toBe('INCOME')
    expect(
      toFlexTx({
        ...row,
        kind: 'INCOME',
        amount: 500,
        refundOf: { kind: 'FEE', excludeFromBudget: false },
      }).kind,
    ).toBe('INCOME')
  })
})
