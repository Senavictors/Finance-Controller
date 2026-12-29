'use client'

import * as React from 'react'
import { Check } from 'lucide-react'

import { CategoryIcon, Chip, ListRow } from '@/components/fc'

import { filterCategories, matchesSearch, type FilterableCategory } from './category-filter'

export type PickerCategory = FilterableCategory & {
  icon?: string | null
  colorKey?: string | null
}

const RECENT_LIMIT = 4
const NONE_LABEL = 'Sem categoria'

export type CategoryPickerProps = {
  categories: readonly PickerCategory[]
  /** `null` é "Sem categoria". */
  selectedId: string | null
  onPick: (categoryId: string | null) => void
  /** Sugestões para o lançamento, no topo (só na lista). */
  suggestedIds?: readonly string[]
  /** Usadas há pouco, mais recente primeiro (só na lista). */
  recentIds?: readonly string[]
  /** Oferece "Sem categoria". */
  allowNone?: boolean
  /** `list`: linhas com ícone e "Pai › Filho"; `chips`: compacto. */
  layout?: 'list' | 'chips'
}

/** Seletor de categoria com busca, comum à captura e à Inbox. */
export function CategoryPicker({
  categories,
  selectedId,
  onPick,
  suggestedIds = [],
  recentIds = [],
  allowNone = false,
  layout = 'list',
}: CategoryPickerProps) {
  const [query, setQuery] = React.useState('')
  const searching = query.trim() !== ''
  const byId = new Map(categories.map((category) => [category.id, category]))
  const results = filterCategories(categories, query)
  const showNone = allowNone && matchesSearch(NONE_LABEL, query)

  const pick = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? [])
  const suggested = searching ? [] : pick(suggestedIds)
  const recent = searching
    ? []
    : pick([...new Set(recentIds)].filter((id) => !suggestedIds.includes(id))).slice(
        0,
        RECENT_LIMIT,
      )

  const row = (category: PickerCategory, keyPrefix = '') => {
    const parent = category.parentId ? byId.get(category.parentId) : undefined
    return (
      <ListRow
        key={`${keyPrefix}${category.id}`}
        leading={
          <CategoryIcon size="sm" icon={category.icon ?? undefined} colorKey={category.colorKey} />
        }
        title={parent ? `${parent.name} › ${category.name}` : category.name}
        trailing={check(selectedId === category.id)}
        onPress={() => onPick(category.id)}
      />
    )
  }

  const section = (label: string, items: PickerCategory[], keyPrefix: string) =>
    items.length > 0 ? (
      <div>
        <p className="fc-text-label text-fc-text-3">{label}</p>
        {items.map((category) => row(category, keyPrefix))}
      </div>
    ) : null

  return (
    <div data-slot="category-picker" className="flex flex-col gap-3">
      {/* `type="search"` não conta como formulário alterado no sheet. Sem `fc-text-*`: o campo
          herda os >= 16px do `globals.css`, sem zoom do iOS. */}
      <input
        type="search"
        aria-label="Buscar categoria"
        placeholder="Buscar categoria"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        className="min-h-fc-touch rounded-fc-sm border-fc-rim bg-fc-glass text-fc-text placeholder:text-fc-text-3 focus-visible:border-fc-iris w-full min-w-0 border px-4 outline-none"
      />

      {results.length === 0 && !showNone ? (
        <p role="status" className="fc-text-body text-fc-text-2 py-4 text-center">
          Nenhuma categoria encontrada.
        </p>
      ) : layout === 'chips' ? (
        <div className="flex flex-wrap gap-3">
          {results.map((category) => (
            <Chip
              key={category.id}
              selected={category.id === selectedId}
              onPress={() => onPick(category.id)}
            >
              {category.name}
            </Chip>
          ))}
        </div>
      ) : (
        <>
          {section('Sugestões', suggested, 'sug:')}
          {section('Recentes', recent, 'rec:')}
          <div>
            {showNone ? (
              <ListRow
                title={NONE_LABEL}
                trailing={check(selectedId === null)}
                onPress={() => onPick(null)}
              />
            ) : null}
            {results.map((category) => row(category))}
          </div>
        </>
      )}
    </div>
  )
}

function check(selected: boolean) {
  return selected ? <Check aria-label="Selecionado" className="text-fc-iris size-5" /> : undefined
}
