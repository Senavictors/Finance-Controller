import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import { describe, expect, it } from 'vitest'

import { USER, day, makeCardsEnv } from '@/server/modules/cards/application/test-helpers'

import { CardNotConfigured, CardOverviewView, CardStrip, NoCards } from './_components/cards-view'
import CartoesError from './error'

const render = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)
const ctx = { userId: USER }

describe('tela Cartões (SSR)', () => {
  it('mostra fatura, limite, próximas, parcelas e compras', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 90_000,
      installmentCount: 3,
      date: day('2026-10-04'),
      description: 'Televisão',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    const html = render(createElement(CardOverviewView, { overview }))
    for (const text of [
      'Fatura de 17/10',
      'vence em 12 dias',
      'Limite',
      'Próximas faturas',
      'Parcelas por mês',
      'Compras parceladas',
      'Compras da fatura de 17/10',
      'Total da fatura',
      'Televisão',
      'href="/mais/contas"',
      'href="/cartoes?cartao=card&amp;fatura=2026-11#compras"',
    ]) {
      expect(html).toContain(text)
    }
  })

  it('fatura sem lançamentos', async () => {
    const env = makeCardsEnv()
    const overview = await env.svc.getCardOverview(ctx, 'card')
    const html = render(createElement(CardOverviewView, { overview }))
    expect(html).toContain('Nenhum lançamento nesta fatura')
    expect(html).not.toContain('Próximas faturas')
  })

  it('fatura com crédito (total negativo)', async () => {
    const env = makeCardsEnv()
    const purchase = await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 10_000,
      date: day('2026-10-03'),
      description: 'Mercado',
    })
    env.setNow('2026-10-12')
    await env.svc.refundCardTransaction(ctx, {
      originalTransactionId: purchase.installments[0]!.transactionId,
      amount: 10_000,
      date: day('2026-10-12'),
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    const html = render(createElement(CardOverviewView, { overview }))
    expect(html).toContain('Crédito a seu favor')
    expect(html).toContain('Estorno')
  })

  it('compra com estorno ganha o selo, o valor riscado e voltou/ficou (FC2-EX-22)', async () => {
    const env = makeCardsEnv()
    const purchase = await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 10_000,
      date: day('2026-10-03'),
      description: 'sintetico-compra',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    const id = purchase.installments[0]!.transactionId
    const view = (situation: 'estornado' | 'estornado-em-parte') =>
      render(
        createElement(CardOverviewView, {
          overview,
          refunds: { [id]: { situation, returnedCents: 4_000, remainingCents: 6_000 } },
        }),
      )
    const part = view('estornado-em-parte')
    for (const text of ['Estornado em parte', 'voltou', 'ficou', '60,00', 'Valor do gasto:']) {
      expect(part).toContain(text)
    }
    expect(part).not.toContain('line-through')
    expect(part).not.toContain('Valor estornado')
    const full = view('estornado')
    expect(full).toContain('line-through')
    expect(full).toContain('Valor estornado:')
    expect(full).toContain('>Estornado<')
    expect(full).not.toContain('voltou')
  })

  it('estados vazio, não configurado e faixa de cartões', () => {
    expect(render(createElement(NoCards))).toContain('href="/mais/contas"')
    expect(render(createElement(CardNotConfigured, { name: 'Cartão Exemplo' }))).toContain(
      'Cartão Exemplo',
    )
    const strip = render(
      createElement(CardStrip, {
        selectedId: 'b',
        cards: ['a', 'b'].map((id) => ({
          id,
          name: `Cartão ${id}`,
          type: 'CREDIT_CARD',
          isArchived: false,
          creditLimit: null,
          closingDay: null,
          dueDay: null,
        })),
      }),
    )
    expect(strip.match(/aria-current="page"/g)).toHaveLength(1)
    expect(strip).toContain('snap-x')
  })
})

describe('erro de leitura', () => {
  it('mostra mensagem e ação de tentar de novo, sem o texto do erro', () => {
    const html = render(createElement(CartoesError, { retry: () => {} }))
    expect(html).toContain('Não deu para carregar os cartões')
    expect(html).toContain('Tentar de novo')
    expect(html).toContain('role="alert"')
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
  it('Cartões sem valores', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 90_000,
      installmentCount: 3,
      date: day('2026-10-04'),
      description: 'sintetico-compra',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(hiddenHtml(createElement(CardOverviewView, { overview }))).not.toMatch(/R\$\s*-?\d/)
  })
})
