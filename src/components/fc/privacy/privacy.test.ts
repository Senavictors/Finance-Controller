import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AmountText } from '@/components/fc/amount-text'
import { ListRow } from '@/components/fc/list-row'
import { ProgressBar } from '@/components/fc/progress-bar'
import { BarList, Columns, InsightCard, MonthBars, StackedBar, Stat } from '@/components/insights'

import { maskText } from './mask'
import { DEFAULT_PREFERENCES, readPreferences } from './preferences'
import { PrivacyProvider } from './privacy-provider'
import { Money } from './sensitive'

const render = (hidden: boolean, ...children: React.ReactNode[]) =>
  renderToStaticMarkup(
    h(
      PrivacyProvider,
      { initial: { ...DEFAULT_PREFERENCES, hidden } } as React.ComponentProps<
        typeof PrivacyProvider
      >,
      ...children,
    ),
  )
const LEAK = /R\$\s*-?\d|\d%/

const screen = [
  h(AmountText, { key: 'a', cents: 4290 }),
  h(Money, { key: 'm', cents: -100000000 }),
  h(Stat, { key: 's', label: 'Entradas', cents: 4290, hint: 'média R$ 10,00' }),
  h(MonthBars, {
    key: 'mb',
    points: [{ month: '2026-10', income: 500, expense: 900, net: -400, count: 1 }],
  }),
  h(Columns, { key: 'c', items: [{ key: 'seg', label: 'segunda', value: 500 }] }),
  h(StackedBar, { key: 'sb', parts: [{ key: 'x', label: 'Cartão', value: 500 }] }),
  h(BarList, {
    key: 'bl',
    rows: [{ key: 'x', label: 'Mercado', cents: 500, ratio: 1, detail: '40% do mês' }],
  }),
  h(InsightCard, {
    key: 'i',
    insight: {
      id: 'sintetico',
      tone: 'critical',
      title: 'Você gastou R$ 12,00 a mais',
      detail: 'Saíram R$ 1.234,56 (35% da renda).',
      action: 'Corte R$ 5,00.',
      amount: 1200,
    },
  }),
  h(ListRow, { key: 'l', title: 'sintetico', subtitle: `média ${'R$\u00a012,00'}` }),
  h(ProgressBar, { key: 'p', value: 0.4, label: 'Uso' }),
]

describe('modo privacidade', () => {
  it('não deixa valor nem percentual no HTML (texto, title, aria e tabelas)', () => {
    expect(render(false, ...screen)).toMatch(LEAK)
    const html = render(true, ...screen).replace(/style="[^"]*"/g, '')
    expect(html).not.toMatch(LEAK)
    expect(html).toContain('valor oculto')
  })

  it('máscara e preferências', () => {
    expect(maskText('-R$ 1,00 e 12,5%')).toBe('R$\u00a0•••• e ••%')
    expect(readPreferences(() => undefined)).toEqual(DEFAULT_PREFERENCES)
    expect(readPreferences((name) => (name === 'fc-privacy' ? '1' : undefined)).hidden).toBe(true)
  })
})

/** Formatadores e textos que passam por um primitivo que mascara (toast, chip, `Sensitive`). */
const ALLOWED = [
  'components/fc/lib/amount.ts',
  'components/fc/amount-text.tsx',
  'components/fc/privacy/sensitive.tsx',
  'components/fc/index.ts',
  'components/capture/capture-state.ts',
  'components/insights/index.tsx',
  'components/planejar/budget-section.tsx',
  'components/planejar/lines-section.tsx',
  'components/planejar/recurring-section.tsx',
  'app/(app)/hoje/page.tsx',
  'app/(app)/hoje/_components/cash-chart.tsx',
  // Transporte: o texto passa por `Sensitive`; o `aria-label` do chip troca o valor no modo oculto.
  'app/(app)/hoje/_components/transport-card.tsx',
  'app/(app)/hoje/_components/transport-view.ts',
  'app/(app)/mais/analise/page.tsx',
  'app/(app)/mais/contas/account-ui.ts',
  'app/(app)/mais/contas/reconcile-ui.ts',
]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path.replaceAll('\\', '/')]
  })
}

describe('varredura de formatação', () => {
  it('ninguém formata dinheiro fora dos pontos conhecidos', () => {
    const offenders = ['src/app', 'src/components']
      .flatMap(files)
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.ts$/.test(path))
      .filter((path) =>
        /formatCurrency\b|formatAmountText\(|currency:/.test(readFileSync(path, 'utf8')),
      )
      .map((path) => path.replace('src/', ''))
      .filter((path) => !ALLOWED.includes(path))
    expect(offenders).toEqual([])
  })
})
