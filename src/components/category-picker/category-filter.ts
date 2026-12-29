/** Filtro e ordenação do seletor de categoria (FC2-EX-31). Puro. */

export type FilterableCategory = { id: string; name: string; parentId?: string | null }

/** Sem acentos, sem diferença de maiúsculas e sem espaços sobrando. */
export function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Cada palavra da busca precisa aparecer no texto. Busca vazia casa com tudo. */
export function matchesSearch(text: string, query: string): boolean {
  const target = normalizeSearch(text)
  return normalizeSearch(query)
    .split(' ')
    .every((term) => target.includes(term))
}

/**
 * Categorias em ordem de árvore (pai seguido dos filhos, mantendo a ordem de entrada) que casam
 * com a busca. O nome do pai conta para o filho, como no rótulo "Pai › Filho"; o pai entra
 * junto quando um filho casa. Filho cujo pai não está na lista é tratado como raiz.
 */
export function filterCategories<T extends FilterableCategory>(
  categories: readonly T[],
  query: string,
): T[] {
  const ids = new Set(categories.map((category) => category.id))
  const children = new Map<string | null, T[]>()
  for (const category of categories) {
    const parentId = category.parentId && ids.has(category.parentId) ? category.parentId : null
    const siblings = children.get(parentId)
    if (siblings) siblings.push(category)
    else children.set(parentId, [category])
  }

  const visit = (category: T, lineage: string): T[] => {
    const path = `${lineage} ${category.name}`
    const below = (children.get(category.id) ?? []).flatMap((child) => visit(child, path))
    return below.length > 0 || matchesSearch(path, query) ? [category, ...below] : []
  }

  return (children.get(null) ?? []).flatMap((root) => visit(root, ''))
}
