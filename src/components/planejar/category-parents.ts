/** Parentesco das categorias (filha -> mãe), só para os textos de Planejar. */
export type CategoryParents = Readonly<Record<string, string>>

/** Ancestrais da categoria, da mãe para a raiz (protege de ciclos). */
export function ancestorIds(categoryId: string, parents: CategoryParents): string[] {
  const chain: string[] = []
  let current: string | undefined = parents[categoryId]
  while (current !== undefined && current !== categoryId && !chain.includes(current)) {
    chain.push(current)
    current = parents[current]
  }
  return chain
}
