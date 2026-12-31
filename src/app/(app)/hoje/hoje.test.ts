import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import { describe, expect, it } from 'vitest'

import {
  computeAvailable,
  type AvailableInput,
  type AvailableView,
  type DueItem,
} from '@/server/modules/budget'

import { chartScale } from './_components/chart-scale'
import { AvailablePanel } from './_components/available-panel'
import { dueSoonItems } from './_components/due-soon'
import { Hero } from './_components/hero'

const brl = (value: string) => `R$${String.fromCharCode(160)}${value}`

// Dados fictícios.
const item = (
  id: string,
  date: string,
  amountCents: number,
  extra?: Partial<DueItem>,
): DueItem => ({
  id: `sintetico-${id}`,
  source: 'PLANNED_TX',
  kind: 'OUTFLOW',
  date,
  amountCents,
  label: `Conta ${id}`,
  isOverdue: date < '2026-10-05',
  ...extra,
})

function view(
  input: Partial<AvailableInput>,
  budget: Partial<AvailableView['budget']> = {},
): AvailableView {
  const full: AvailableInput = {
    today: '2026-10-05',
    cycle: { start: '2026-10-05', end: '2026-11-04' },
    nextIncomeDate: null,
    accounts: [{ id: 'sintetico-conta', balanceCents: 500_000, overdraftLimitCents: 0 }],
    items: [],
    flexCents: 150_000,
    spentFlexCents: 0,
    cushionCents: 0,
    ...input,
  }
  return {
    ...computeAvailable(full),
    today: full.today,
    nextIncomeDate: full.nextIncomeDate,
    budget: {
      isVirtual: false,
      mode: 'INCOME_CYCLE',
      flexCents: full.flexCents,
      spentFlexCents: full.spentFlexCents,
      cushionCents: full.cushionCents,
      assumptions: [],
      ...budget,
    },
    dueItems: full.items,
    outstanding: [],
    limits: {
      items: [],
      allocatedCents: 0,
      overAllocatedCents: 0,
      restCategories: [],
      uncoveredCents: 0,
    },
  }
}

const hero = (value: AvailableView) => renderToStaticMarkup(createElement(Hero, { view: value }))

const squeezed = view({
  nextIncomeDate: '2026-11-05',
  accounts: [{ id: 'sintetico-conta', balanceCents: -30_000, overdraftLimitCents: 100_000 }],
  items: [
    item('fatura', '2026-10-25', 80_000, { source: 'STATEMENT' }),
    item('internet', '2026-10-30', 10_000),
  ],
})

describe('Hero', () => {
  it('Normal: livre, R$/dia, dias, limite, ritmo e aura calm', () => {
    const html = hero(view({}))
    expect(html).toContain('data-mode="NORMAL"')
    expect(html).toContain('data-aura-state="calm"')
    expect(html).toContain('Livre para gastar até 04/11')
    expect(html).toContain(brl('1.500,00'))
    expect(html).toContain(brl('48,38'))
    expect(html).toContain('31 dias')
    expect(html).toContain('limite: flex')
    expect(html).toContain('dentro do ritmo')
  })

  it('Normal limitado pelo caixa e com livre negativo', () => {
    const html = hero(
      view({
        accounts: [{ id: 'sintetico-conta', balanceCents: 10_000, overdraftLimitCents: 0 }],
        cushionCents: 20_000,
      }),
    )
    expect(html).toContain('limite: caixa')
    expect(html).toContain('Acima do que cabe')
    expect(html).toContain('text-fc-out')
  })

  it('Aperto: falta, data da renda e o que vence antes', () => {
    const html = hero(squeezed)
    expect(html).toContain('data-mode="APERTO"')
    expect(html).toContain('data-aura-state="hot"')
    expect(html).toContain('Falta até o salário')
    expect(html).toContain(brl('200,00'))
    expect(html).toContain('Renda prevista 05/11 · em 31 dias')
    expect(html).toContain('Conta fatura')
    expect(html).toContain('href="#caixa"')
  })

  it('Flex não definido: convida a definir, sem mostrar zero como resposta', () => {
    const html = hero(view({ flexCents: 0 }, { isVirtual: true }))
    expect(html).toContain('href="/planejar"')
    expect(html).toContain('Definir Flex')
    expect(html).not.toContain('Livre para gastar')
    expect(html).not.toContain(brl('0,00'))
  })
})

describe('painel', () => {
  it('mostra vencimentos, caixa com faixa do limite e composição', () => {
    const html = renderToStaticMarkup(createElement(AvailablePanel, { view: squeezed }))
    expect(html).toContain('Vence em breve')
    expect(html).toContain('data-slot="overdraft-band"')
    expect(html).toContain('Caixa no fim do ciclo')
    expect(html).not.toContain('NaN')
  })

  it('vence em breve: atrasados primeiro e corte em 14 dias', () => {
    const value = view({
      items: [
        item('proxima', '2026-10-10', 1_000),
        item('longe', '2026-10-30', 1_000),
        item('atrasada', '2026-09-28', 1_000),
      ],
    })
    expect(dueSoonItems(value).map((entry) => entry.id)).toEqual([
      'sintetico-atrasada',
      'sintetico-proxima',
    ])
  })

  it('escala inclui zero e piso, e série constante não divide por zero', () => {
    const scale = chartScale([380_000, -120_000], -100_000, 100)
    expect(scale.y(380_000)).toBe(0)
    expect(scale.y(-120_000)).toBe(100)
    expect(Number.isFinite(chartScale([0, 0], 0, 100).y(0))).toBe(true)
  })
})

const hiddenHtml = (children: React.ReactNode) =>
  renderToStaticMarkup(
    createElement(
      PrivacyProvider,
      { initial: { ...DEFAULT_PREFERENCES, hidden: true } } as React.ComponentProps<
        typeof PrivacyProvider
      >,
      children,
    ),
  )

describe('privacidade', () => {
  it('Hero e painel sem valores', () => {
    for (const node of [
      createElement(Hero, { view: squeezed }),
      createElement(AvailablePanel, { view: squeezed }),
    ]) {
      expect(hiddenHtml(node)).not.toMatch(/R\$\s*-?\d/)
    }
  })
})
