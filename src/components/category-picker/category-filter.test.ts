import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { filterCategories, matchesSearch, normalizeSearch } from './category-filter'
import { CategoryPicker } from './category-picker'

const categories = [
  { id: 'saude', name: 'Saúde', parentId: null },
  { id: 'casa', name: 'Moradia', parentId: null },
  { id: 'farmacia', name: 'Farmácia', parentId: 'saude' },
  { id: 'luz', name: 'Energia elétrica', parentId: 'casa' },
  { id: 'dentista', name: 'Dentista', parentId: 'saude' },
  { id: 'orfa', name: 'Órfã', parentId: 'arquivada' },
]
const ids = (query: string) => filterCategories(categories, query).map((c) => c.id)

describe('normalizeSearch', () => {
  it('tira acento, caixa e espaços sobrando', () => {
    expect(normalizeSearch('  Energia   ELÉTRICA ')).toBe('energia eletrica')
    expect(matchesSearch('Farmácia', 'MACIA')).toBe(true)
    expect(matchesSearch('Farmácia', 'fármá')).toBe(true)
    expect(matchesSearch('Farmácia', 'mercado')).toBe(false)
  })
})

describe('filterCategories', () => {
  it('sem busca devolve tudo em ordem de árvore', () => {
    expect(ids('')).toEqual(['saude', 'farmacia', 'dentista', 'casa', 'luz', 'orfa'])
    expect(ids('   ')).toHaveLength(categories.length)
  })

  it('filho que casa traz o pai, sem os irmãos', () => {
    expect(ids('far')).toEqual(['saude', 'farmacia'])
    expect(ids('eletr')).toEqual(['casa', 'luz'])
  })

  it('nome do pai traz o pai e os filhos, ignorando acento', () => {
    expect(ids('sau')).toEqual(['saude', 'farmacia', 'dentista'])
    expect(ids('saúde dent')).toEqual(['saude', 'dentista'])
  })

  it('filho sem o pai na lista continua encontrável', () => {
    expect(ids('orfa')).toEqual(['orfa'])
  })

  it('nada casa', () => {
    expect(ids('zzz')).toEqual([])
  })
})

describe('CategoryPicker (SSR)', () => {
  const render = (props: Partial<Parameters<typeof CategoryPicker>[0]>) =>
    renderToStaticMarkup(
      createElement(CategoryPicker, {
        categories,
        selectedId: null,
        onPick: () => {},
        ...props,
      }),
    )

  it('tem busca, recentes sem repetir a sugestão e "Sem categoria"', () => {
    const html = render({
      allowNone: true,
      suggestedIds: ['luz'],
      recentIds: ['luz', 'dentista', 'dentista', 'sumida'],
    })
    expect(html).toContain('type="search"')
    expect(html).toContain('Sem categoria')
    expect(html.match(/Moradia › Energia elétrica/g)).toHaveLength(2)
    expect(html.match(/Saúde › Dentista/g)).toHaveLength(2)
    expect(html.indexOf('Sugestões')).toBeLessThan(html.indexOf('Recentes'))
  })

  it('lista vazia mostra a mensagem', () => {
    expect(render({ categories: [] })).toContain('Nenhuma categoria encontrada.')
  })
})

describe('normalizeSearch com cedilha', () => {
  it('"alimentacao" encontra "Alimentação" e o contrário', () => {
    expect(matchesSearch('Alimentação', 'alimentacao')).toBe(true)
    expect(matchesSearch('Alimentacao', 'AÇÃO')).toBe(true)
    expect(matchesSearch('Serviços', 'servico')).toBe(true)
  })
})
