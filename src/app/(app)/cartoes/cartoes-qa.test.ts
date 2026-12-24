import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { USER, day, makeCardsEnv } from '@/server/modules/cards/application/test-helpers'
import { CardsError } from '@/server/modules/cards'

import { CardOverviewView } from '@/app/(app)/cartoes/_components/cards-view'
import { dayMonth, fullDay } from '@/app/(app)/cartoes/cartoes-ui'
import CartoesPage from '@/app/(app)/cartoes/page'

/** Testes do QA (FC2-F3-06): seleção, parcelas e histórico sem pagamentos. */

const state = vi.hoisted(() => ({
  session: null as null | { userId: string },
  accounts: [] as unknown[],
  overview: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  usePathname: () => '/cartoes',
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`)
  },
}))
vi.mock('@/server/auth', () => ({ validateSession: async () => state.session }))
vi.mock('@/server/modules/accounts/service', () => ({
  getAccountsService: () => ({ listAccounts: async () => ({ accounts: state.accounts }) }),
}))
vi.mock('@/server/modules/cards/service', () => ({
  getCardsService: () => ({ getCardOverview: state.overview }),
}))

const ctx = { userId: USER }
const account = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Cartão ${id}`,
  type: 'CREDIT_CARD',
  isArchived: false,
  creditLimit: 500_000,
  closingDay: 10,
  dueDay: 17,
  ...extra,
})

const view = (node: ReactNode) => renderToStaticMarkup(node)

async function page(params: Record<string, string | string[]> = {}) {
  return view(await CartoesPage({ searchParams: Promise.resolve(params) }))
}

/** 24 meses de compras sintéticas sem nenhum pagamento de fatura. */
async function seedUnpaidHistory() {
  const env = makeCardsEnv()
  for (let i = 0; i < 24; i += 1) {
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 10_000,
      date: new Date(Date.UTC(2024, 8 + i, 1, 12)),
      description: `Compra sintética ${i + 1}`,
    })
  }
  const overview = await env.svc.getCardOverview(ctx, 'card')
  return { overview, html: view(createElement(CardOverviewView, { overview })) }
}

describe('page.tsx: seleção pela URL e erros', () => {
  beforeEach(() => {
    state.session = { userId: USER }
    state.accounts = [account('a'), account('old', { isArchived: true })]
    state.overview.mockReset()
    state.overview.mockRejectedValue(new CardsError('CARD_NOT_CONFIGURED', 'sintético'))
  })

  it('sem sessão redireciona para o login', async () => {
    state.session = null
    await expect(page()).rejects.toThrow('REDIRECT:/login')
  })

  it.each(['inexistente', 'other-card', 'old', ''])(
    'cartao=%s cai no primeiro cartão ativo do usuário',
    async (cartao) => {
      const html = await page({ cartao, fatura: 'lixo' })
      expect(state.overview).toHaveBeenCalledWith({ userId: USER }, 'a', { statementKey: 'lixo' })
      expect(html).not.toContain('Cartão old')
    },
  )

  it('parâmetro repetido usa o primeiro valor', async () => {
    await page({ cartao: ['a', 'x'], fatura: ['2026-11', '2026-12'] })
    expect(state.overview).toHaveBeenCalledWith({ userId: USER }, 'a', { statementKey: '2026-11' })
  })

  it('CARD_NOT_CONFIGURED não quebra a página', async () => {
    expect(await page()).toContain('Falta configurar o cartão')
  })

  it('cartão sem dias configurados não chama o use-case', async () => {
    state.accounts = [account('a', { closingDay: null })]
    expect(await page()).toContain('Falta configurar o cartão')
    expect(state.overview).not.toHaveBeenCalled()
  })

  it('outros erros sobem', async () => {
    state.overview.mockRejectedValue(new Error('falha sintética'))
    await expect(page()).rejects.toThrow('falha sintética')
  })
})

describe('getCardOverview: parcelas e seleção', () => {
  it('parcela antecipada sai das parcelas futuras', async () => {
    const env = makeCardsEnv()
    const created = await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 90_000,
      installmentCount: 3,
      date: day('2026-10-04'),
      description: 'Televisão',
    })
    await env.svc.advanceInstallments(ctx, {
      purchaseId: created.purchase.id,
      installmentNumbers: [3],
      date: day('2026-10-05'),
      discountAmount: 0,
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(overview.installmentsByMonth).toEqual([
      { statementKey: '2026-11', amount: 30_000, count: 1 },
    ])
    expect(overview.activePurchases[0]).toMatchObject({
      remainingCount: 1,
      lastStatementKey: '2026-11',
    })
    expect(overview.current.total).toBe(60_000)
  })

  it('parcela movida conta na fatura de destino, igual ao total da fatura', async () => {
    const env = makeCardsEnv()
    const created = await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 60_000,
      installmentCount: 2,
      date: day('2026-10-04'),
      description: 'Televisão',
    })
    await env.svc.moveTransactionToStatement(ctx, {
      transactionId: created.installments[1]!.transactionId,
      targetStatementKey: '2026-12',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(overview.upcoming.map((s) => [s.statementKey, s.total, s.installmentsAmount])).toEqual([
      ['2026-12', 30_000, 30_000],
    ])
  })

  it('só sincroniza e lê o cartão pedido', async () => {
    const env = makeCardsEnv()
    const list = vi.spyOn(env.cardsRepo, 'listStatements')
    const purchases = vi.spyOn(env.cardsRepo, 'listPurchases')
    await env.svc.getCardOverview(ctx, 'card')
    expect(new Set(list.mock.calls.map((call) => call[1]))).toEqual(new Set(['card']))
    expect(list).toHaveBeenCalledTimes(2) // um no sync (com lock), um na visão
    expect(purchases).toHaveBeenCalledTimes(1)
  })

  it('datas de fatura não deslocam o dia e o prazo usa o dia de São Paulo', async () => {
    expect(process.env.TZ).toBe('America/Sao_Paulo')
    expect(dayMonth(new Date('2026-11-05T00:00:00.000Z'))).toBe('05/11')
    expect(fullDay(new Date('2026-11-05T00:00:00.000Z'))).toBe('05/11/2026')
    const env = makeCardsEnv()
    // 23h de 05/10 em São Paulo já é 06/10 em UTC
    env.deps.clock = () => new Date('2026-10-06T02:00:00.000Z')
    const overview = await env.svc.getCardOverview(ctx, 'card2')
    expect(overview.current.daysToDue).toBe(31)
  })

  it('à vista movida para a próxima fatura não vira parcela', async () => {
    const env = makeCardsEnv()
    const created = await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 12_000,
      date: day('2026-10-03'),
      description: 'Mercado',
    })
    await env.svc.moveTransactionToStatement(ctx, {
      transactionId: created.installments[0]!.transactionId,
      targetStatementKey: '2026-11',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(overview.installmentsByMonth).toEqual([])
    expect(overview.upcoming.map((s) => s.installmentsAmount)).toEqual([0])
  })

  it('à vista com data futura não aparece em "Compras parceladas"', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 12_000,
      date: day('2026-11-03'),
      description: 'Assinatura',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    expect(overview.activePurchases).toEqual([])
  })
})

describe('histórico sem pagamentos (24 faturas vencidas)', () => {
  const HERO = '>Fatura de 17/10</h2>'
  const summaryOf = (html: string) =>
    html.match(/<section data-slot="open-previous".*?<\/section>/)![0]

  it('a fatura atual vem antes de um único resumo recolhido', async () => {
    const { overview, html } = await seedUnpaidHistory()
    expect(overview.openPrevious.statements).toHaveLength(24)
    expect(overview.openPrevious.openTotal).toBe(240_000)
    expect(html.match(/data-slot="open-previous"/g)).toHaveLength(1)
    expect(html.match(/data-slot="banner"/g)).toHaveLength(1)
    const heroAt = html.indexOf(HERO)
    expect(heroAt).toBeGreaterThan(-1)
    expect(heroAt).toBeLessThan(html.indexOf('data-slot="open-previous"'))
    const summary = summaryOf(html)
    expect(summary).toContain('24 faturas anteriores em aberto')
    expect(summary).toContain('2.400,00')
    expect(summary).toContain('<details>')
  })

  it('24 rótulos distintos, do mais recente ao mais antigo, com ano fora do corrente', async () => {
    const { html } = await seedUnpaidHistory()
    const titles = [...summaryOf(html).matchAll(/>(Fatura de [^<]*)</g)].map((match) => match[1])
    expect(titles).toHaveLength(24)
    expect(new Set(titles).size).toBe(24)
    expect(titles[0]).toBe('Fatura de 17/08')
    expect(titles.at(-1)).toBe('Fatura de 17/09/2024')
  })

  it('fatura antiga selecionada abre só o resumo, com aria-current no item', async () => {
    const env = makeCardsEnv()
    for (const iso of ['2025-10-01', '2025-11-01']) {
      await env.svc.createCardPurchase(ctx, {
        accountId: 'card',
        amount: 10_000,
        date: day(iso),
        description: 'Compra sintética',
      })
    }
    const overview = await env.svc.getCardOverview(ctx, 'card', { statementKey: '2025-10' })
    const html = view(createElement(CardOverviewView, { overview }))
    const summary = summaryOf(html)
    expect(summary).toContain('<details open="">')
    expect(summary.match(/aria-current="true"/g)).toHaveLength(1)
    expect(html.match(/<details[^>]* open=""/g)).toHaveLength(1)
    expect(html).toContain('Compras da fatura de 17/10/2025')
  })

  it('com uma só fatura em aberto não há <details> no resumo', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 10_000,
      date: day('2026-09-01'),
      description: 'Compra sintética',
    })
    const overview = await env.svc.getCardOverview(ctx, 'card')
    const summary = summaryOf(view(createElement(CardOverviewView, { overview })))
    expect(summary).toContain('1 fatura anterior em aberto')
    expect(summary).not.toContain('<details')
    expect(summary).toContain('ver compras')
  })

  it('a fatura atual recebe aria-current só quando é a selecionada', async () => {
    const env = makeCardsEnv()
    await env.svc.createCardPurchase(ctx, {
      accountId: 'card',
      amount: 90_000,
      installmentCount: 3,
      date: day('2026-10-04'),
      description: 'Televisão',
    })
    const hero = async (statementKey?: string) => {
      const overview = await env.svc.getCardOverview(ctx, 'card', { statementKey })
      const html = view(createElement(CardOverviewView, { overview }))
      return html.match(/<a[^>]*>Ver compras<\/a>/)![0]
    }
    expect(await hero()).toContain('aria-current="true"')
    expect(await hero('2026-11')).not.toContain('aria-current')
  })
})
