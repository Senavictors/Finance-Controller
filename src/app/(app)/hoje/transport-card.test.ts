import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import {
  MAX_MARK_ITEMS,
  type TransportItem,
  type TransportOverview,
} from '@/server/modules/transport'

import { TransportCard } from './_components/transport-card'
import { TransportList, type TransportListProps } from './_components/transport-list'
import {
  MAX_BATCH,
  applyChanges,
  cardState,
  chipName,
  suggestionChanges,
  toggleChange,
} from './_components/transport-view'

vi.mock('./transport-actions', () => ({ markTransportPurposeAction: vi.fn() }))

const brl = (value: string) => `R$${String.fromCharCode(160)}${value}`

// Dados fictícios (exemplo de referência da FC2-EX-37).
const item = (id: string, extra?: Partial<TransportItem>): TransportItem => ({
  id: `sintetico-${id}`,
  date: '2026-10-19',
  description: 'Corrida Exemplo',
  netCents: 1_800,
  purpose: null,
  suggested: 'WORK',
  ...extra,
})

const overview = (extra?: Partial<TransportOverview>): TransportOverview => ({
  today: '2026-10-20',
  cycle: { start: '2026-10-05', end: '2026-11-04', dayIndex: 16, daysInCycle: 31 },
  limitCents: 60_000,
  status: 'OK',
  spentCents: 35_500,
  spentTodayCents: 2_500,
  remainingCents: 24_500,
  byPurpose: { workCents: 27_500, personalCents: 6_000, unmarkedCents: 2_000 },
  days: { total: 21, elapsed: 10, remaining: 11, isTodayPresential: true },
  allowancePerDayCents: 2_454,
  averageWorkPerDayCents: 2_500,
  daysThatFit: 10,
  isPartial: true,
  pendingCount: 1,
  items: [item('a')],
  ...extra,
})

const card = (extra?: Partial<TransportOverview>) =>
  renderToStaticMarkup(createElement(TransportCard, { overview: overview(extra) }))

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

const text = (html: string) => html.replace(/<span class="sr-only">.*?<\/span>|<[^>]+>/g, '')

describe('TransportCard: estados', () => {
  it('normal: responde teto, por dia e custo real', () => {
    const html = card()
    const visible = text(html)
    expect(html).toContain('data-state="NORMAL"')
    expect(visible).toContain('Transporte até 04/11')
    expect(visible).toContain(`${brl('24,54')} por dia presencial`)
    expect(visible).toContain(`Faltam 11 dias · hoje já foram ${brl('25,00')}`)
    expect(visible).toContain(`${brl('355,00')} de ${brl('600,00')}`)
    expect(visible).toContain('Trabalho 275,00')
    expect(visible).toContain('Pessoal 60,00')
    expect(visible).toContain('A marcar 20,00')
    expect(visible).toContain(`Média de ${brl('25,00')} por dia de trabalho (parcial).`)
    expect(visible).toContain('Cabem 10 dos 11 dias.')
    expect(visible).toContain('Marcar 1 gasto')
    expect(html).toContain('data-slot="progress-marker"')
  })

  it('normal com valor por dia zero diz que o teto acabou; média zero some', () => {
    const visible = text(
      card({
        status: 'WARN',
        allowancePerDayCents: 0,
        averageWorkPerDayCents: 0,
        daysThatFit: null,
        pendingCount: 0,
      }),
    )
    expect(visible).toContain('O teto acabou')
    expect(visible).toContain('perto do teto')
    expect(visible).not.toContain('Média de')
    expect(visible).toContain('Ver gastos')
  })

  it('dias que cabem concordam no singular', () => {
    const oneDay = { total: 21, elapsed: 20, remaining: 1, isTodayPresential: true }
    expect(text(card({ days: oneDay, daysThatFit: 1 }))).toContain('Cabe o dia que falta.')
    expect(text(card({ days: oneDay, daysThatFit: 0 }))).toContain('Não cabe o dia que falta.')
    expect(text(card({ daysThatFit: 1 }))).toContain('Cabe 1 dos 11 dias.')
  })

  it('sem teto: gasto, divisão e link; sem gasto e sem teto o cartão some', () => {
    const none = {
      limitCents: null,
      status: null,
      remainingCents: null,
      allowancePerDayCents: null,
      daysThatFit: null,
    }
    const html = card(none)
    expect(html).toContain('data-state="NO_LIMIT"')
    expect(html).toContain('href="/planejar"')
    expect(text(html)).toContain(`${brl('355,00')} gastos no ciclo`)
    expect(text(html)).toContain('Trabalho 275,00')
    expect(text(html)).not.toContain('Média de')
    expect(html).not.toContain('progressbar')
    expect(card({ ...none, spentCents: 0, items: [] })).toBe('')
  })

  it('acima do teto: quanto passou e dias que faltam, sem valor por dia', () => {
    const html = card({ status: 'OVER', spentCents: 61_000, remainingCents: -1_000 })
    const visible = text(html)
    expect(html).toContain('data-state="OVER"')
    expect(visible).toContain(`Passou ${brl('10,00')} do teto`)
    expect(visible).toContain('Ainda faltam 11 dias presenciais')
    expect(visible).not.toContain('por dia presencial')
  })

  it('sem regra de renda: só o que resta', () => {
    const html = card({
      days: null,
      allowancePerDayCents: null,
      averageWorkPerDayCents: null,
      daysThatFit: null,
    })
    expect(html).toContain('data-state="NO_RULE"')
    expect(text(html)).toContain(`Restam ${brl('245,00')} do teto`)
    expect(text(html)).not.toContain('por dia')
  })

  it('sem dia presencial até o fim do ciclo', () => {
    const html = card({
      days: { total: 21, elapsed: 21, remaining: 0, isTodayPresential: false },
      allowancePerDayCents: null,
      daysThatFit: 0,
    })
    expect(html).toContain('data-state="NO_DAYS"')
    expect(text(html)).toContain(`Restam ${brl('245,00')}`)
    expect(text(html)).toContain('Nenhum dia presencial até 04/11')
    expect(text(html)).not.toContain('Cabem')
  })

  it('acima do teto vem antes da falta de regra', () => {
    expect(cardState(overview({ remainingCents: -1, days: null }))).toBe('OVER')
  })
})

const list = (props?: Partial<TransportListProps>) =>
  createElement(TransportList, {
    items: [
      item('a'),
      item('b', { date: '2026-10-18', suggested: 'PERSONAL', purpose: 'PERSONAL' }),
    ],
    tab: 'all',
    onTab: () => {},
    busy: new Set<string>(),
    onMark: () => {},
    onAccept: () => {},
    explainAllowance: true,
    ...props,
  })

describe('TransportList', () => {
  it('agrupa por dia, explica a conta e não mostra a sugestão como selecionada', () => {
    const html = renderToStaticMarkup(list())
    expect(html).toContain('19/10 · dia presencial · sugestão: Trabalho')
    expect(html).toContain('18/10 · sugestão: Pessoal')
    expect(html).toContain('vai só para o trabalho')
    expect(html).toContain('Aceitar 1 sugestão')
    expect(html).toContain(`aria-label="Trabalho, Corrida Exemplo, ${brl('18,00')}"`)
    // Só o "Pessoal" já gravado está pressionado.
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(3)
  })

  it('"A marcar" sem pendência diz que está tudo marcado', () => {
    const html = renderToStaticMarkup(
      list({ tab: 'pending', items: [item('b', { purpose: 'WORK' })] }),
    )
    expect(html).toContain('Tudo marcado neste ciclo')
    expect(html).not.toContain('Aceitar')
  })

  it('regras de toque, lote e resposta otimista', () => {
    const marked = item('a', { purpose: 'WORK' })
    expect(toggleChange(marked, 'WORK')).toEqual({ id: marked.id, purpose: null })
    expect(toggleChange(marked, 'PERSONAL').purpose).toBe('PERSONAL')
    expect(suggestionChanges([marked, item('b'), item('c', { suggested: null })])).toEqual([
      { id: 'sintetico-b', purpose: 'WORK' },
    ])
    const many = Array.from({ length: 130 }, (_, index) => item(String(index)))
    expect(suggestionChanges(many)).toHaveLength(MAX_BATCH)
    expect(MAX_BATCH).toBe(MAX_MARK_ITEMS)
    expect(applyChanges([marked], [{ id: marked.id, purpose: null }])[0]?.purpose).toBeNull()
  })
})

describe('transporte no modo privacidade', () => {
  it('cartão e lista sem nenhum valor, nem no nome do chip', () => {
    const secret = item('a', { description: 'Corrida Exemplo R$ 18,00' })
    for (const node of [
      createElement(TransportCard, { overview: overview({ items: [secret] }) }),
      createElement(TransportCard, {
        overview: overview({ remainingCents: -1_000, status: 'OVER' }),
      }),
      list({ items: [secret] }),
    ]) {
      const html = hiddenHtml(node)
      expect(html).not.toMatch(/R\$\s*-?\d/)
      expect(html).not.toMatch(/\d,\d{2}/)
    }
    expect(chipName('WORK', secret, true)).not.toMatch(/\d/)
  })
})
