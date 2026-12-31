/** O que é transporte (RN-02). */
import { categoryBuckets, type BucketLine } from '@/server/modules/budget/domain/buckets'

export const TRANSPORT_CATEGORY_KEY = 'transporte'

export interface TransportCategory {
  id: string
  /** Chave estável da categoria (padrões do sistema). */
  key: string
  parentId: string | null
}

export const transportRootId = (categories: readonly TransportCategory[]) =>
  categories.find((category) => category.key === TRANSPORT_CATEGORY_KEY)?.id ?? null

/** A categoria `transporte` e todas as descendentes, inclusive arquivadas. */
export function transportTreeIds(categories: readonly TransportCategory[]): Set<string> {
  const rootId = transportRootId(categories)
  const ids = new Set<string>(rootId === null ? [] : [rootId])
  let grew = ids.size > 0
  while (grew) {
    grew = false
    for (const category of categories) {
      if (category.parentId !== null && ids.has(category.parentId) && !ids.has(category.id)) {
        ids.add(category.id)
        grew = true
      }
    }
  }
  return ids
}

/**
 * A árvore de transporte sem as subcategorias que têm linha própria em OUTRO balde (mesma regra de
 * `categoryBuckets`): o que o ciclo conta como transporte.
 */
export function transportCategoryIds(
  categories: readonly TransportCategory[],
  lines: readonly BucketLine[],
): Set<string> {
  const rootId = transportRootId(categories)
  if (rootId === null) return new Set()
  const buckets = categoryBuckets(categories, lines)
  return new Set(
    [...transportTreeIds(categories)].filter((id) => buckets.get(id) === buckets.get(rootId)),
  )
}
