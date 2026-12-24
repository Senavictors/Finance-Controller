import { describe, expect, it } from 'vitest'

import type { Draft } from '@/server/modules/capture/domain'

import { enrichDraft, type EnrichInput } from './enrich-draft'
import type { CategoryRef, MerchantMemory } from './types'

const TODAY = '2026-12-23'

const categories: CategoryRef[] = [
  { id: 'del', name: 'Delivery', type: 'EXPENSE' },
  { id: 'rest', name: 'Restaurantes', type: 'EXPENSE' },
  { id: 'mer', name: 'Mercado', type: 'EXPENSE' },
  { id: 'sal', name: 'Salário', type: 'INCOME' },
]

function draft(patch: Partial<Draft> = {}): Draft {
  return {
    rawText: 'ifood 30',
    kind: 'EXPENSE',
    isRefund: false,
    amountCents: 3000,
    installments: null,
    description: 'ifood',
    account: null,
    toAccount: null,
    date: TODAY,
    dateSource: 'DEFAULT',
    tags: [],
    confidence: 1,
    missing: [],
    warnings: [],
    needsFallback: false,
    spans: [],
    ...patch,
  }
}

function memory(patch: Partial<MerchantMemory> = {}): MerchantMemory {
  return {
    id: 'm1',
    key: 'ifood',
    name: 'iFood',
    defaultCategoryId: null,
    recentCategoryIds: [],
    accountUsage: [],
    nature: null,
    ...patch,
  }
}

function enrich(d: Draft, patch: Partial<EnrichInput> = {}) {
  return enrichDraft(d, {
    memory: memory(),
    recentAccountId: null,
    categories,
    today: TODAY,
    ...patch,
  })
}

describe('enrichDraft: categoria', () => {
  it('CA-02: default promovido, 0.90 e contagem real no motivo', () => {
    const result = enrich(draft(), {
      memory: memory({ defaultCategoryId: 'del', recentCategoryIds: ['del', 'del', 'del'] }),
    })
    expect(result).toMatchObject({
      merchantKey: 'ifood',
      categoryId: 'del',
      categorySource: 'MERCHANT_DEFAULT',
      categoryReason: "Você usou 'Delivery' nas últimas 3 vezes",
      alternatives: [],
    })
  })

  it('3 recentes iguais promovem mesmo sem default gravado', () => {
    const result = enrich(draft(), { memory: memory({ recentCategoryIds: ['del', 'del', 'del'] }) })
    expect(result.categorySource).toBe('MERCHANT_DEFAULT')
  })

  it('default com recentes divergentes e sem recentes', () => {
    const mixed = enrich(draft(), {
      memory: memory({ defaultCategoryId: 'del', recentCategoryIds: ['rest', 'del', 'del'] }),
    })
    expect(mixed.categoryReason).toBe("Você usou 'Delivery' em 2 das últimas 3 vezes")
    expect(mixed.alternatives).toEqual([
      {
        categoryId: 'rest',
        source: 'MERCHANT_RECENT',
        confidence: 0.55,
        reason: "Você usou 'Restaurantes' em 1 das últimas 3 vezes",
      },
    ])
    const seeded = enrich(draft(), { memory: memory({ defaultCategoryId: 'mer' }) })
    expect(seeded.categoryReason).toBe("Categoria padrão deste estabelecimento: 'Mercado'")
  })

  it.each([
    [['del'], "Você usou 'Delivery' na última vez"],
    [['del', 'del'], "Você usou 'Delivery' nas últimas 2 vezes"],
  ])('%j => recente 0.55', (recentCategoryIds, reason) => {
    const result = enrich(draft(), { memory: memory({ recentCategoryIds }) })
    expect(result).toMatchObject({
      categoryId: 'del',
      categorySource: 'MERCHANT_RECENT',
      categoryReason: reason,
    })
  })

  it('CA-03: divergência sem default: nulo e no máximo 2 alternativas distintas', () => {
    const two = enrich(draft(), { memory: memory({ recentCategoryIds: ['del', 'rest'] }) })
    expect(two.categoryId).toBeNull()
    expect(two.categorySource).toBeNull()
    expect(two.categoryReason).toBeNull()
    expect(two.alternatives.map((a) => a.categoryId)).toEqual(['del', 'rest'])

    const three = enrich(draft(), { memory: memory({ recentCategoryIds: ['del', 'rest', 'mer'] }) })
    expect(three.alternatives.map((a) => a.categoryId)).toEqual(['del', 'rest'])
  })

  it('CA-06: tipo incompatível e categoria apagada são descartados', () => {
    const wrong = enrich(draft(), {
      memory: memory({ defaultCategoryId: 'sal', recentCategoryIds: ['sal', 'sal', 'sal'] }),
    })
    expect(wrong).toMatchObject({ categoryId: null, alternatives: [] })
    const deleted = enrich(draft(), {
      memory: memory({ defaultCategoryId: 'apagada', recentCategoryIds: ['apagada'] }),
    })
    expect(deleted.categoryId).toBeNull()
    const income = enrich(draft({ kind: 'INCOME' }), {
      memory: memory({ recentCategoryIds: ['sal', 'del'] }),
    })
    expect(income.categoryId).toBe('sal')
  })

  it('estorno e transferência não recebem categoria', () => {
    const known = memory({ defaultCategoryId: 'sal', recentCategoryIds: ['sal'] })
    expect(
      enrich(draft({ kind: 'INCOME', isRefund: true }), { memory: known }).categoryId,
    ).toBeNull()
    const transfer = enrich(draft({ kind: 'TRANSFER' }), { memory: known })
    expect(transfer).toMatchObject({ categoryId: null, merchantKey: null })
  })

  it('merchant nulo ou desconhecido: sem categoria, conta do texto intacta', () => {
    const account = { id: 'texto', source: 'TEXT' as const }
    const known = memory({ defaultCategoryId: 'del' })
    const empty = enrich(draft({ description: '  ', account }), { memory: known })
    expect(empty).toMatchObject({ merchantKey: null, categoryId: null, account })
    const unknown = enrich(draft({ account }), { memory: null })
    expect(unknown).toMatchObject({ merchantKey: 'ifood', categoryId: null, account })
  })
})

describe('enrichDraft: conta', () => {
  const accountUsage = [
    { accountId: 'a1', count: 5, lastUsedAt: '2026-12-01' },
    { accountId: 'a2', count: 3, lastUsedAt: '2026-12-20' },
  ]

  it('sugere a mais usada sem alterar draft.account', () => {
    const input = draft()
    const result = enrich(input, { memory: memory({ accountUsage }), recentAccountId: 'a9' })
    expect(result.accountSuggestion).toEqual({
      id: 'a1',
      reason: "Conta mais usada em 'iFood' nos últimos 90 dias",
    })
    expect(result.account).toBeNull()
    expect(input).not.toHaveProperty('accountSuggestion')
  })

  it.each(['TEXT', 'DEFAULT'] as const)(
    'não sugere quando o Draft já traz conta (%s)',
    (source) => {
      const result = enrich(draft({ account: { id: 'x', source } }), {
        memory: memory({ accountUsage }),
        recentAccountId: 'a9',
      })
      expect(result.accountSuggestion).toBeNull()
    },
  )

  it('cai na última conta usada, ou em nada', () => {
    const old = [{ accountId: 'a1', count: 5, lastUsedAt: '2026-01-01' }]
    expect(
      enrich(draft(), { memory: memory({ accountUsage: old }), recentAccountId: 'a9' })
        .accountSuggestion,
    ).toEqual({ id: 'a9', reason: 'Última conta usada' })
    expect(enrich(draft(), { memory: null }).accountSuggestion).toBeNull()
  })

  it('transferência nunca sugere o destino como origem', () => {
    const transfer = draft({ kind: 'TRANSFER', toAccount: { id: 'a2' } })
    expect(enrich(transfer, { recentAccountId: 'a2' }).accountSuggestion).toBeNull()
    expect(enrich(transfer, { recentAccountId: 'a1' }).accountSuggestion?.id).toBe('a1')
  })
})
