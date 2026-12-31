import type { BudgetBucket, FlexWatchlist } from './types'

/** Classificação das categorias nos 3 baldes a partir das linhas do ciclo. Puro. */

export interface CategoryNode {
  id: string
  parentId: string | null
}

export interface BucketLine {
  bucket: BudgetBucket
  categoryId: string | null
  plannedCents: number
}

/** A própria categoria e seus ancestrais, da mais específica para a raiz (protege de ciclos). */
export function lineage(id: string, parents: ReadonlyMap<string, string | null>): string[] {
  const chain: string[] = []
  let current: string | null = id
  while (current !== null && !chain.includes(current)) {
    chain.push(current)
    current = parents.get(current) ?? null
  }
  return chain
}

export const parentMap = (categories: readonly CategoryNode[]) =>
  new Map(categories.map((category) => [category.id, category.parentId]))

/**
 * Balde de cada categoria: o da linha da própria categoria ou do ancestral mais próximo com
 * linha; sem nenhuma, FLEX.
 */
export function categoryBuckets(
  categories: readonly CategoryNode[],
  lines: readonly BucketLine[],
): Map<string, BudgetBucket> {
  const parents = parentMap(categories)
  const byCategory = new Map<string, BudgetBucket>()
  for (const line of lines) {
    if (line.categoryId !== null) byCategory.set(line.categoryId, line.bucket)
  }
  return new Map(
    categories.map((category) => {
      const owner = lineage(category.id, parents).find((id) => byCategory.has(id))
      return [category.id, owner === undefined ? 'FLEX' : byCategory.get(owner)!]
    }),
  )
}

/** Linhas FLEX com categoria e planejado > 0 são watchlists (somam as subcategorias). */
export function watchlistsFromLines(
  categories: readonly CategoryNode[],
  lines: readonly BucketLine[],
): FlexWatchlist[] {
  const parents = parentMap(categories)
  return lines
    .filter((line) => line.bucket === 'FLEX' && line.categoryId !== null && line.plannedCents > 0)
    .map((line) => ({
      categoryId: line.categoryId!,
      limitCents: line.plannedCents,
      memberCategoryIds: categories
        .filter((category) => lineage(category.id, parents).includes(line.categoryId!))
        .map((category) => category.id),
    }))
}
