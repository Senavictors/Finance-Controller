import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import { describe, expect, it, vi } from 'vitest'

import { computeAllocation, type PlanView } from '@/server/modules/budget'

vi.mock('next/navigation', () => ({
  usePathname: () => '/planejar',
  useRouter: () => ({ refresh: () => {} }),
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
const session = vi.hoisted(() => ({ current: null as { userId: string } | null }))
vi.mock('@/server/auth', () => ({ validateSession: async () => session.current }))
vi.mock('@/server/modules/budget/infra/default-deps', () => ({
  getPlanDeps: () => ({}),
  getBudgetDeps: () => ({}),
}))
vi.mock('@/server/modules/recurring/infra/default-deps', () => ({
  getRecurringDeps: () => ({}),
}))
vi.mock('@/server/modules/categories/infra/default-repository', () => ({
  prismaCategoryRepository: {},
}))

import { PlanningView } from '@/components/planejar/planning-view'
import PlanejarPage from './page'

/** O formato de moeda usa espaço não separável entre `R$` e o número. */
const brl = (value: string) => `R$${String.fromCharCode(160)}${value}`

const debt = (id: string, name: string, monthlyRate: number) => ({
  id,
  name,
  kind: 'CONSIGNADO' as const,
  monthlyRate,
  outstandingCents: 100_000,
  monthlyCostCents: Math.round(100_000 * monthlyRate),
  cycleInstallmentCents: 0,
  payoffDate: '2027-03-10',
  overdueCount: 0,
  overdueCents: 0,
  linkable: true,
})

// Dados fictícios.
const plan: PlanView = {
  today: '2026-12-10',
  cycle: {
    start: '2026-12-01',
    end: '2026-12-30',
    dayIndex: 10,
    daysInCycle: 30,
    daysRemaining: 21,
  },
  income: {
    configured: true,
    totalCents: 450_000,
    events: [
      {
        ruleName: 'Renda Exemplo',
        paymentDate: '2026-12-07',
        baseCents: 300_000,
        presentialDays: 10,
        perDayCents: 15_000,
        additionalCents: 150_000,
        totalCents: 450_000,
        received: false,
      },
    ],
  },
  das: { amountCents: 8_000, dueDate: '2026-12-21' },
  mei: {
    year: 2026,
    accumulatedCents: 4_000_000,
    ceilingCents: 8_100_000,
    pct: 49.4,
    message: null,
  },
  allocation: computeAllocation({
    incomeCents: 300_000,
    fixedCents: 200_000,
    installmentsCents: 50_000,
    dasCents: 0,
    nonMonthlyProvisionCents: 0,
    flexCents: 100_000,
  }),
  series: [
    {
      id: 's1',
      name: 'Internet Exemplo',
      kind: 'BILL',
      amountCents: 10_000,
      nextDate: '2026-12-15',
      accountName: 'Conta Exemplo',
    },
  ],
  fixedCents: 10_000,
  outstanding: [
    {
      id: 'o1',
      name: 'Luz Exemplo',
      amountCents: 9_000,
      date: '2026-12-01',
      daysOverdue: 9,
      isIncome: false,
    },
  ],
  debts: {
    items: [debt('d1', 'Cheque Exemplo', 0.08), debt('d2', 'Consignado Exemplo', 0.02)],
    totalOutstandingCents: 200_000,
    totalMonthlyCostCents: 10_000,
  },
  flex: {
    isVirtual: false,
    inheritedFrom: null,
    flexCents: 90_000,
    spentCents: 15_000,
    remainingCents: 75_000,
    cushionCents: 5_000,
    pace: 0.5,
    idealSpentTodayCents: 30_000,
    categories: [
      {
        categoryId: 'mercado',
        name: 'Mercado',
        icon: null,
        colorKey: 'cat-2',
        spentCents: 15_000,
        plannedCents: 30_000,
        pctOfFlex: 16.6,
        status: 'OK',
      },
    ],
    watchlists: [
      {
        categoryId: 'mercado',
        name: 'Mercado',
        spentCents: 15_000,
        limitCents: 30_000,
        pct: 50,
        status: 'OK',
      },
    ],
    limits: { items: [], allocatedCents: 0, overAllocatedCents: 0, restCategories: [] },
    suggestion: {
      flexCents: 80_000,
      capacityCents: 80_000,
      obligationsCents: 0,
      shortfallCents: 0,
      basis: 'CAPACITY',
      cyclesUsed: 0,
    },
  },
  livingCost: { monthlyCents: 473_000, perDayCents: 15_766, monthsCovered: 2 },
  goals: [
    {
      id: 'g1',
      kind: 'RESERVE',
      name: 'Reserva Exemplo',
      status: 'ACTIVE',
      targetCents: 100_000,
      savedCents: 25_000,
      targetDate: '2027-06-01',
      priority: 0,
      accountId: null,
      loanId: null,
      categoryId: null,
      notes: null,
      reached: false,
      purchased: false,
      loanMissing: false,
      progress: {
        goalId: 'g1',
        percent: 25,
        remainingCents: 75_000,
        monthlyNeededCents: 15_000,
        etaDate: null,
        onTrack: null,
      },
    },
  ],
  accounts: [],
  categories: [],
  unavailable: [],
}

const render = (view: PlanView) =>
  renderToStaticMarkup(createElement(PlanningView, { plan: view, series: [], budget: null }))

describe('tela Planejar (SSR)', () => {
  it('renderiza as seções na ordem do celular com os valores formatados', () => {
    const html = render(plan)
    const titles = [
      'Orçamento do ciclo',
      'Linhas do orçamento',
      'Renda e alocação',
      'Contas fixas previstas',
      'Metas',
      'Dívidas',
      'Quanto custa a sua vida',
    ]
    const positions = titles.map((title) => html.indexOf(`>${title}</h2>`))
    expect(positions.every((index) => index >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    for (const value of ['3.000,00', '150,00', '80,00', '4.730,00', '157,66']) {
      expect(html).toContain(brl(value))
    }
    expect(html).toContain('10 dias presenciais')
    expect(html).toContain('Sua reserva cobre 2,0 meses.')
    expect(html).toContain('Editar flex')
    expect(html).toContain(`Sugerido: ${brl('800,00')}`)
    expect(html).toContain('Luz Exemplo')
    expect(html).toContain('aria-label="Desativar Internet Exemplo"')
    expect(html).toContain('Reserva Exemplo')
    expect(html).toContain('Aportar')
  })

  it('excesso mostra o trecho em --fc-out e quanto falta', () => {
    const html = render({
      ...plan,
      allocation: computeAllocation({
        incomeCents: 300_000,
        fixedCents: 200_000,
        installmentsCents: 50_000,
        dasCents: 0,
        nonMonthlyProvisionCents: 0,
        flexCents: 100_000,
      }),
    })
    expect(html).toContain(`falta ${brl('500,00')} para sair do vermelho`)
    expect(html).toMatch(/data-slot="allocation-excess" class="bg-fc-out/)
  })

  it('marcador do dia na posição e dívidas na ordem recebida', () => {
    const html = render(plan)
    expect(html.match(/data-slot="progress-marker"[^>]*left:33\.3/g)).toHaveLength(2)
    expect(html.indexOf('Cheque Exemplo')).toBeLessThan(html.indexOf('Consignado Exemplo'))
    expect(html).toContain('8,00% a.m.')
  })

  it('estados vazios: sem renda, flex zero (sem marcador), sem dívidas e sem metas', () => {
    const html = render({
      ...plan,
      income: { configured: false, totalCents: 0, events: [] },
      allocation: null,
      das: null,
      mei: null,
      debts: { items: [], totalOutstandingCents: 0, totalMonthlyCostCents: 0 },
      goals: [],
      flex: { ...plan.flex!, flexCents: 0, categories: [], watchlists: [], suggestion: null },
    })
    expect(html).toContain('href="/mais"')
    expect(html).toContain('Defina o flex deste ciclo')
    expect(html).not.toContain('data-slot="progress-marker"')
    expect(html).toContain('Nenhuma dívida em aberto')
    expect(html).toContain('Nenhuma meta ainda')
  })

  it('fonte indisponível não vira estado vazio positivo', () => {
    const html = render({
      ...plan,
      unavailable: ['DEBTS'],
      debts: { items: [], totalOutstandingCents: 0, totalMonthlyCostCents: 0 },
    })
    expect(html).toContain('Não foi possível carregar as dívidas')
    expect(html).not.toContain('Nenhuma dívida em aberto')
  })

  it('a página exige sessão', async () => {
    session.current = null
    await expect(PlanejarPage()).rejects.toThrow('redirect:/login')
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
  it('Planejar sem valores', () => {
    const node = createElement(PlanningView, { plan, series: [], budget: null })
    expect(hiddenHtml(node)).not.toMatch(/R\$\s*-?\d/)
  })
})
