import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { BudgetSection } from '@/components/planejar/budget-section'
import { LineForm } from '@/components/planejar/line-sheet'
import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import type { BudgetLineView, PlanLimit, PlanView } from '@/server/modules/budget'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const brl = (value: string) => `R$${String.fromCharCode(160)}${value}`
const text = (html: string) => html.replace(/<span class="sr-only">.*?<\/span>|<[^>]+>/g, '')

// Dados fictícios.
const limit = (key: string, label: string, extra?: Partial<PlanLimit>): PlanLimit => ({
  key,
  kind: 'CATEGORY',
  lineId: key,
  categoryId: key,
  categoryName: label,
  label,
  parentKey: null,
  limitCents: 90_000,
  spentCents: 70_000,
  remainingCents: 20_000,
  availableCents: 20_000,
  pct: 77.7,
  pace: 1.2,
  idealSpentTodayCents: 45_000,
  status: 'OK',
  ...extra,
})

const row = (categoryId: string, name: string, plannedCents: number | null) => ({
  categoryId,
  name,
  icon: null,
  colorKey: null,
  spentCents: 10_000,
  plannedCents,
  pctOfFlex: 5,
  status: 'OK' as const,
})

const flex: NonNullable<PlanView['flex']> = {
  isVirtual: false,
  inheritedFrom: null,
  flexCents: 300_000,
  spentCents: 140_000,
  remainingCents: 160_000,
  cushionCents: 0,
  pace: 1,
  idealSpentTodayCents: 150_000,
  categories: [
    row('comida', 'Comida fora', 90_000),
    row('entrega', 'Entrega', null),
    row('mercado', 'Mercado', 80_000),
  ],
  watchlists: [],
  limits: {
    items: [
      limit('comida', 'Comida fora'),
      limit('restaurantes', 'Restaurantes', {
        parentKey: 'comida',
        limitCents: 40_000,
        spentCents: 38_000,
        remainingCents: 2_000,
        availableCents: 2_000,
        status: 'WARN',
      }),
      limit('rest', 'Lazer e outros', {
        kind: 'REST',
        categoryId: null,
        categoryName: null,
        lineId: null,
      }),
    ],
    allocatedCents: 90_000,
    overAllocatedCents: 0,
    restCategories: [{ categoryId: 'cinema', name: 'Cinema Exemplo', spentCents: 12_300 }],
  },
  suggestion: null,
}

const plan = (value: PlanView['flex']): PlanView =>
  ({
    cycle: { start: '2026-10-05', end: '2026-11-04', dayIndex: 16, daysInCycle: 31 },
    flex: value,
  }) as PlanView

const section = (value: PlanView['flex'] = flex) =>
  createElement(BudgetSection, {
    plan: plan(value),
    busy: false,
    onEdit: () => {},
    onUseSuggestion: () => {},
    categoryParents: { entrega: 'comida', restaurantes: 'comida' },
  })

describe('cartão Limites em Planejar', () => {
  it('usa as linhas da Hoje, com restante, sublimite e o que entra em Lazer e outros', () => {
    const html = renderToStaticMarkup(section())
    const visible = text(html)
    expect(html).toContain('aria-label="Limites"')
    expect(visible).not.toContain('Vigiadas')
    expect(visible).toContain(`Comida forarestam ${brl('200,00')}`)
    expect(html).toContain('<span class="sr-only">, dentro de Comida fora</span>')
    expect(visible).toContain('O que entra aqui')
    expect(visible).toContain('É o Flex menos os outros limites. Para mudar, edite o Flex.')
    expect(visible).toContain(`Cinema Exemplo${brl('123,00')}`)
  })

  it('marca só a barra que soma subcategorias também listadas', () => {
    const visible = text(renderToStaticMarkup(section()))
    expect(visible.match(/com as subcategorias/g)).toHaveLength(1)
    expect(visible.indexOf('com as subcategorias')).toBeLessThan(visible.indexOf('Entrega'))
  })

  it('sem nenhuma linha que seja limite o cartão não aparece', () => {
    const rest = flex.limits.items.filter((item) => item.kind === 'REST')
    const html = renderToStaticMarkup(section({ ...flex, limits: { ...flex.limits, items: rest } }))
    expect(html).not.toContain('aria-label="Limites"')
  })

  it('modo privacidade: nenhum valor', () => {
    const html = renderToStaticMarkup(
      createElement(
        PrivacyProvider,
        { initial: { ...DEFAULT_PREFERENCES, hidden: true } } as React.ComponentProps<
          typeof PrivacyProvider
        >,
        section(),
      ),
    )
    expect(html).not.toMatch(/R\$\s*-?\d/)
    expect(html).not.toContain('reais')
  })
})

describe('ajuda da linha vigiada', () => {
  const lines: BudgetLineView[] = [
    {
      id: 'linha-comida',
      bucket: 'FLEX',
      categoryId: 'comida',
      label: 'Comida fora',
      plannedCents: 90_000,
      cyclePlannedCents: 90_000,
      sortOrder: 0,
    } as unknown as BudgetLineView,
  ]
  const form = (categoryId: string) =>
    renderToStaticMarkup(
      createElement(LineForm, {
        line: {
          ...lines[0],
          id: 'linha-editada',
          categoryId,
          label: 'Linha Exemplo',
        },
        lines,
        categories: [{ id: categoryId, name: 'Categoria Exemplo', type: 'EXPENSE' }],
        categoryParents: { entrega: 'comida' },
        onSave: async () => null,
      }),
    )

  it('categoria própria separa um limite', () => {
    expect(form('transporte')).toContain(
      'Separa um limite para a categoria. Aumentar este limite diminui o de Lazer e outros.',
    )
  })

  it('dentro de outra com limite não muda Lazer e outros', () => {
    expect(form('entrega')).toContain(
      'Fica dentro do limite de Comida fora e não muda Lazer e outros.',
    )
  })
})
