/** Sugestões de categoria e conta para um Draft (RN-03, RN-05, RN-06, RN-07). Puro. */

import type { Draft } from '@/server/modules/capture/domain'

import { RECENT_CATEGORY_LIMIT } from './compute-memory'
import { preferredAccount } from './history'
import { normalizeMerchantKey } from './normalize-merchant'
import type { CategoryRef, CategorySuggestion, EnrichedDraft, MerchantMemory } from './types'

export const CONFIDENCE_DEFAULT = 0.9
export const CONFIDENCE_RECENT = 0.55
export const MAX_ALTERNATIVES = 2

export type EnrichInput = {
  memory: MerchantMemory | null
  recentAccountId: string | null
  categories: CategoryRef[]
  /** 'YYYY-MM-DD' no fuso de negócio. */
  today: string
}

type CategoryPick = { principal: CategorySuggestion | null; alternatives: CategorySuggestion[] }

function lastTimes(count: number): string {
  return count === 1 ? 'na última vez' : `nas últimas ${count} vezes`
}

function suggestCategories(
  draft: Draft,
  memory: MerchantMemory | null,
  categories: CategoryRef[],
): CategoryPick {
  const none: CategoryPick = { principal: null, alternatives: [] }
  if (!memory || draft.kind === 'TRANSFER' || draft.isRefund) return none

  // Só categorias que existem e têm o tipo do lançamento.
  const names = new Map(
    categories.filter((item) => item.type === draft.kind).map((item) => [item.id, item.name]),
  )
  const recent = memory.recentCategoryIds
    .slice(0, RECENT_CATEGORY_LIMIT)
    .filter((id) => names.has(id))
  const distinct = [...new Set(recent)]
  const countOf = (id: string) => recent.filter((item) => item === id).length
  const suggestion = (
    categoryId: string,
    source: CategorySuggestion['source'],
    reason: string,
  ): CategorySuggestion => ({
    categoryId,
    source,
    confidence: source === 'MERCHANT_DEFAULT' ? CONFIDENCE_DEFAULT : CONFIDENCE_RECENT,
    reason,
  })
  const used = (id: string) => `Você usou '${names.get(id)}'`
  const share = (id: string) =>
    suggestion(
      id,
      'MERCHANT_RECENT',
      `${used(id)} em ${countOf(id)} das últimas ${recent.length} vezes`,
    )

  const stored =
    memory.defaultCategoryId && names.has(memory.defaultCategoryId)
      ? memory.defaultCategoryId
      : null
  const allEqual = recent.length === RECENT_CATEGORY_LIMIT && distinct.length === 1
  const promoted = stored ?? (allEqual ? distinct[0]! : null)

  if (promoted) {
    const count = countOf(promoted)
    const reason =
      count === 0
        ? `Categoria padrão deste estabelecimento: '${names.get(promoted)}'`
        : count === recent.length
          ? `${used(promoted)} ${lastTimes(count)}`
          : `${used(promoted)} em ${count} das últimas ${recent.length} vezes`
    return {
      principal: suggestion(promoted, 'MERCHANT_DEFAULT', reason),
      alternatives: distinct.filter((id) => id !== promoted).map(share),
    }
  }
  if (distinct.length === 1) {
    const id = distinct[0]!
    return {
      principal: suggestion(id, 'MERCHANT_RECENT', `${used(id)} ${lastTimes(recent.length)}`),
      alternatives: [],
    }
  }
  return { principal: null, alternatives: distinct.map(share) }
}

function suggestAccount(
  draft: Draft,
  memory: MerchantMemory | null,
  recentAccountId: string | null,
  today: string,
): EnrichedDraft['accountSuggestion'] {
  if (draft.account !== null) return null
  // A origem sugerida de uma transferência nunca pode ser o próprio destino.
  const allowed = (id: string) => id !== draft.toAccount?.id
  if (memory && draft.kind !== 'TRANSFER') {
    const usage = memory.accountUsage.filter((item) => allowed(item.accountId))
    const best = preferredAccount(usage, today)
    if (best) {
      return {
        id: best.accountId,
        reason: `Conta mais usada em '${memory.name}' nos últimos 90 dias`,
      }
    }
  }
  if (recentAccountId && allowed(recentAccountId)) {
    return { id: recentAccountId, reason: 'Última conta usada' }
  }
  return null
}

/** Não altera o Draft recebido: as sugestões vão em campos próprios. */
export function enrichDraft(draft: Draft, input: EnrichInput): EnrichedDraft {
  const merchantKey =
    draft.kind === 'TRANSFER' ? null : normalizeMerchantKey(draft.description) || null
  // Sem chave não há merchant: memória recebida por engano é ignorada.
  const memory = merchantKey === null ? null : input.memory
  const { principal, alternatives } = suggestCategories(draft, memory, input.categories)
  return {
    ...draft,
    merchantKey,
    categoryId: principal?.categoryId ?? null,
    categorySource: principal?.source ?? null,
    categoryReason: principal?.reason ?? null,
    alternatives: alternatives.slice(0, MAX_ALTERNATIVES),
    accountSuggestion: suggestAccount(draft, memory, input.recentAccountId, input.today),
  }
}
