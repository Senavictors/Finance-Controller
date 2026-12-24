import { describe, expect, it, vi } from 'vitest'

import type { CategoryRecord } from '@/server/modules/categories'
import { ReviewError, type ReviewItem } from '@/server/modules/review'

import { ToolError } from '../kit'
import { REVISAO_TOOLS, type RevisaoDeps } from './revisao'

const item: ReviewItem = {
  id: 'sintetico-txn',
  date: '2030-01-05',
  amount: -1500,
  description: 'sintetico-padaria',
  rawDescription: null,
  accountId: 'a1',
  accountName: 'sintetico-conta',
  kind: 'EXPENSE',
  categoryId: null,
  categoryName: null,
  reasons: ['SEM_CATEGORIA'],
  suggestions: [],
  plannedMatches: [],
  duplicateIds: [],
}

function setup() {
  const review = {
    listReviewQueue: vi.fn(async () => ({ items: [item], snoozed: 1 })),
    reviewSummary: vi.fn(),
    resolveReviewItem: vi.fn(async () => ({
      id: item.id,
      categoryId: 'c1',
      reviewed: true,
      rule: null,
      ruleCondition: null,
      warning: 'sintetico-sem-regra',
    })),
    markReviewed: vi.fn(),
    snoozeReviewItem: vi.fn(async () => {
      throw new ReviewError('REVIEW_INVALID', 'sintetico-indisponivel')
    }),
  }
  const deps: RevisaoDeps = {
    review,
    listCategories: async () => [
      { id: 'c1', key: 'mercado', name: 'Mercado', isArchived: false } as CategoryRecord,
    ],
  }
  const run = (name: string, args: unknown) =>
    REVISAO_TOOLS.find((t) => t.name === name)!.run(deps, { userId: 'u1' }, args)
  return { review, run }
}

describe('tools de revisão', () => {
  it('lista em reais com os adiados', async () => {
    const { run } = setup()
    expect(await run('listar_para_revisao', {})).toMatchObject({
      total: 1,
      adiados: 1,
      itens: [{ id: 'sintetico-txn', valor: -15, motivos: ['SEM_CATEGORIA'] }],
    })
  })

  it('devolve descrição original e tipo, e pagina por offset', async () => {
    const { review, run } = setup()
    review.listReviewQueue.mockResolvedValue({
      items: [item, { ...item, id: 'sintetico-txn-2', rawDescription: 'SINTETICO ORIGINAL' }],
      snoozed: 0,
    })
    expect(await run('listar_para_revisao', { limit: 1 })).toMatchObject({ proximoOffset: 1 })
    expect(await run('listar_para_revisao', { limit: 1, offset: 1 })).toMatchObject({
      total: 2,
      proximoOffset: null,
      itens: [{ id: 'sintetico-txn-2', tipo: 'EXPENSE', descricaoOriginal: 'SINTETICO ORIGINAL' }],
    })
    expect(() => run('listar_para_revisao', { offset: -1 })).toThrow()
  })

  it('informa por que a regra não foi criada', async () => {
    const { run } = setup()
    expect(await run('revisar_lancamento', { id: item.id, category: 'mercado' })).toMatchObject({
      regra: null,
      aviso: 'sintetico-sem-regra',
    })
  })

  it('traduz a categoria por nome e converte erro de domínio', async () => {
    const { review, run } = setup()
    await run('revisar_lancamento', { id: item.id, category: 'mercado' })
    expect(review.resolveReviewItem).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ id: item.id, categoryId: 'c1' }),
    )
    await expect(run('adiar_revisao', { id: item.id })).rejects.toThrow(ToolError)
  })
})
