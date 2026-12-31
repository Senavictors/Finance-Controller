import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import {
  computeAvailable,
  computeFlex,
  computeLimits,
  uncoveredLimitsCents,
  type AvailableView,
  type LimitsResult,
} from '@/server/modules/budget'
import type { TransportOverview } from '@/server/modules/transport'

import { AvailablePanel } from './_components/available-panel'
import { LimitsCard } from './_components/limits-card'
import { TransportCard } from './_components/transport-card'

vi.mock('./transport-actions', () => ({ markTransportPurposeAction: vi.fn() }))

const brl = (value: string) => `R$${String.fromCharCode(160)}${value}`
const text = (html: string) => html.replace(/<span class="sr-only">.*?<\/span>|<[^>]+>/g, '')
const spoken = (html: string) => html.replace(/<span aria-hidden="true">.*?<\/span>|<[^>]+>/g, '')

// Dados fictícios: o exemplo de referência da FC2-EX-38.
const cycle = { start: '2026-10-05', end: '2026-11-04' }
const today = '2026-10-20'
const categories = [
  { id: 'transporte', parentId: null },
  { id: 'comida', parentId: null },
  { id: 'restaurantes', parentId: 'comida' },
  { id: 'lazer', parentId: null, key: 'lazer' },
]
const line = (id: string, label: string, plannedCents: number) => ({
  id: `linha-${id}`,
  label,
  bucket: 'FLEX' as const,
  categoryId: id,
  plannedCents,
})
const LINES = [
  line('transporte', 'Transporte', 60_000),
  line('comida', 'Comida fora', 90_000),
  line('restaurantes', 'Restaurantes', 40_000),
]
const SPENT = { transporte: 35_500, comida: 32_000, restaurantes: 38_000, lazer: 70_000 }

interface Scenario {
  spent?: Partial<Record<string, number>>
  lines?: typeof LINES
  flexCents?: number
  freeCents?: number
}

function limitsFor({ spent = SPENT, lines = LINES, flexCents = 300_000 }: Scenario): LimitsResult {
  const spentBy = Object.entries(spent)
  const flex = computeFlex({
    today,
    cycle,
    flexCents,
    flexCategoryIds: categories.map((category) => category.id),
    watchlists: lines.map((item) => ({
      categoryId: item.categoryId,
      limitCents: item.plannedCents,
      memberCategoryIds: categories
        .filter((c) => c.id === item.categoryId || c.parentId === item.categoryId)
        .map((c) => c.id),
    })),
    transactions: spentBy.map(([categoryId, amountCents]) => ({
      id: `sintetico-${categoryId}`,
      date: today,
      amountCents: amountCents!,
      categoryId,
      kind: 'EXPENSE' as const,
      status: 'CLEARED' as const,
      excludeFromBudget: false,
    })),
  })
  return computeLimits({ today, cycle, categories, lines, flex })
}

function view(scenario: Scenario = {}, squeeze = false): AvailableView {
  const limits = limitsFor(scenario)
  const flexCents = scenario.flexCents ?? 300_000
  const base = computeAvailable({
    today,
    cycle,
    nextIncomeDate: squeeze ? '2026-11-05' : null,
    accounts: [
      {
        id: 'sintetico-conta',
        balanceCents: squeeze ? -30_000 : 900_000,
        overdraftLimitCents: 100_000,
      },
    ],
    items: squeeze
      ? [
          {
            id: 'sintetico-fatura',
            source: 'STATEMENT',
            kind: 'OUTFLOW',
            date: '2026-10-25',
            amountCents: 80_000,
            label: 'Fatura Exemplo',
            isOverdue: false,
          },
        ]
      : [],
    flexCents,
    spentFlexCents: 175_500,
    cushionCents: 0,
  })
  const freeCents = scenario.freeCents ?? base.freeCents
  return {
    ...base,
    freeCents,
    today,
    nextIncomeDate: squeeze ? '2026-11-05' : null,
    budget: {
      isVirtual: false,
      mode: 'INCOME_CYCLE',
      flexCents,
      spentFlexCents: 175_500,
      cushionCents: 0,
      assumptions: [],
    },
    dueItems: squeeze
      ? [
          {
            id: 'sintetico-fatura',
            source: 'STATEMENT',
            kind: 'OUTFLOW',
            date: '2026-10-25',
            amountCents: 80_000,
            label: 'Fatura Exemplo',
            isOverdue: false,
          },
        ]
      : [],
    outstanding: [],
    limits: { ...limits, uncoveredCents: uncoveredLimitsCents(limits, freeCents) },
  }
}

const card = (scenario?: Scenario) =>
  renderToStaticMarkup(createElement(LimitsCard, { view: view(scenario) }))

const transport = createElement(TransportCard, {
  overview: {
    today,
    cycle: { ...cycle, dayIndex: 16, daysInCycle: 31 },
    limitCents: 60_000,
    status: 'OK',
    spentCents: 35_500,
    spentTodayCents: 0,
    remainingCents: 24_500,
    byPurpose: { workCents: 0, personalCents: 0, unmarkedCents: 35_500 },
    days: null,
    allowancePerDayCents: null,
    averageWorkPerDayCents: null,
    daysThatFit: null,
    isPartial: false,
    pendingCount: 0,
    items: [],
  } satisfies TransportOverview,
})

describe('LimitsCard', () => {
  it('mostra o restante, o gasto e a situação de cada limite', () => {
    const html = card({ freeCents: 124_500 })
    const visible = text(html)
    expect(visible).toContain('Limites até 04/11')
    expect(visible).toContain(`Transporterestam ${brl('245,00')}`)
    expect(visible).toContain(`${brl('355,00')} de ${brl('600,00')} · acima do ritmo`)
    expect(visible).toContain(`Comida forarestam ${brl('200,00')}`)
    expect(visible).toContain(`${brl('700,00')} de ${brl('900,00')} · acima do ritmo`)
    expect(visible).toContain(`Lazer e outrosrestam ${brl('800,00')}`)
    expect(visible).toContain(`${brl('700,00')} de ${brl('1.500,00')} · dentro do ritmo`)
    expect(visible).toContain(`Total livre no ciclo: ${brl('1.245,00')}`)
    expect(visible).not.toContain('a mais')
    expect(visible).not.toContain('por dia')
    // Três limites principais com barra e marcador; o sublimite não tem.
    expect(html.match(/data-slot="progress-bar"/g)).toHaveLength(3)
    expect(html.match(/data-slot="progress-marker"/g)).toHaveLength(3)
  })

  it('sublimite: recuado, sem barra e com o pai para o leitor de tela', () => {
    const html = card()
    const sub = html.slice(html.indexOf('data-limit="SUB"'), html.indexOf('data-limit="REST"'))
    expect(spoken(sub)).toContain('Restaurantes, dentro de Comida fora')
    expect(text(sub)).toContain(`restam ${brl('20,00')}`)
    expect(text(sub)).toContain(`${brl('380,00')} de ${brl('400,00')} · Atenção`)
    expect(sub).not.toContain('progress-bar')
    expect(text(sub)).not.toContain('limitado por')
  })

  it('sublimite limitado pela mãe mostra o que cabe e diz por quê', () => {
    const html = card({ spent: { comida: 80_000, restaurantes: 9_000 } })
    const sub = text(html.slice(html.indexOf('data-limit="SUB"')))
    expect(sub).toContain(`restam ${brl('10,00')}`)
    expect(sub).toContain('dentro do ritmo · limitado por Comida fora')
  })

  it('mãe estourada: o sublimite com saldo fica negativo e diz que a mãe passou', () => {
    const html = card({ spent: { comida: 90_000, restaurantes: 10_000 } })
    const sub = text(html.slice(html.indexOf('data-limit="SUB"')))
    expect(sub).toContain(`restam -${brl('100,00')}`)
    expect(sub).toContain('Comida fora passou do limite')
    expect(text(html)).toContain(`Passou ${brl('100,00')}`)
  })

  it('estourado e atingido em texto', () => {
    const html = text(card({ spent: { transporte: 72_000, comida: 90_000 } }))
    expect(html).toContain(`Passou ${brl('120,00')}`)
    expect(html).toContain('Limite atingido')
  })

  it('avisos: livre menor que os restantes e linhas acima do Flex', () => {
    const uncovered = text(card({ freeCents: 90_000 }))
    expect(uncovered).toContain(`Os limites somam ${brl('345,00')} a mais do que está livre.`)

    const over = card({ flexCents: 100_000 })
    expect(text(over)).toContain(`As linhas somam ${brl('500,00')} a mais que o Flex.`)
    expect(over).toContain('href="/planejar"')
  })

  it('some sem linha que seja limite ou sem Flex', () => {
    expect(card({ lines: [] })).toBe('')
    expect(card({ flexCents: 0 })).toBe('')
  })

  it('modo privacidade: nenhum valor no HTML', () => {
    const html = renderToStaticMarkup(
      createElement(
        PrivacyProvider,
        { initial: { ...DEFAULT_PREFERENCES, hidden: true } } as React.ComponentProps<
          typeof PrivacyProvider
        >,
        createElement(LimitsCard, {
          view: view({ spent: { transporte: 72_000 }, flexCents: 100_000, freeCents: 1_000 }),
        }),
      ),
    )
    expect(html).toContain('R$')
    expect(html).not.toMatch(/R\$\s*-?\d/)
    expect(html).not.toMatch(/\d,\d{2}/)
    expect(html).not.toContain('reais')
    expect(html).not.toContain('aria-valuenow')
  })
})

describe('ordem dos blocos da Hoje', () => {
  const panel = (squeeze: boolean, withTransport: boolean, scenario: Scenario = {}) =>
    renderToStaticMarkup(
      createElement(AvailablePanel, {
        view: view(scenario, squeeze),
        transport: withTransport ? transport : undefined,
      }),
    )
  /** Rótulos dos blocos na ordem do DOM. */
  const blocks = (html: string) =>
    Array.from(
      html.matchAll(/aria-label="(Limites|Disponível|Transporte)"|>(Vence em breve)</g),
      (match) => match[1] ?? match[2],
    )

  it('Normal: limites, hero, transporte, vencimentos', () => {
    expect(panel(false, true)).toContain('data-mode="NORMAL"')
    expect(blocks(panel(false, true)).slice(0, 3)).toEqual(['Limites', 'Disponível', 'Transporte'])
    expect(blocks(panel(false, false)).slice(0, 2)).toEqual(['Limites', 'Disponível'])
    expect(blocks(panel(false, false))).not.toContain('Transporte')
  })

  it('Aperto: hero, transporte, limites, vencimentos', () => {
    const html = panel(true, true)
    expect(html).toContain('data-mode="APERTO"')
    expect(blocks(html)).toEqual(['Disponível', 'Transporte', 'Limites', 'Vence em breve'])
    expect(blocks(panel(true, false))).toEqual(['Disponível', 'Limites', 'Vence em breve'])
  })

  it('sem linhas a Hoje fica como antes', () => {
    expect(blocks(panel(true, true, { lines: [] }))).toEqual([
      'Disponível',
      'Transporte',
      'Vence em breve',
    ])
    expect(blocks(panel(false, false, { lines: [] }))[0]).toBe('Disponível')
  })
})
