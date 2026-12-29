import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_PREFERENCES } from '@/components/fc/privacy/preferences'
import { PrivacyProvider } from '@/components/fc/privacy/privacy-provider'
import type { PlanView } from '@/server/modules/budget'
import type {
  RecurrenceHealthResult,
  RecurrenceOverviewResult,
  SuggestionView,
  SuggestRecurrencesResult,
} from '@/server/modules/recurring'

vi.mock('next/navigation', () => ({
  usePathname: () => '/planejar/recorrencias',
  useRouter: () => ({ refresh: () => {} }),
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
const auth = vi.hoisted(() => ({ session: null as { userId: string } | null }))
vi.mock('@/server/auth', () => ({ validateSession: async () => auth.session }))
vi.mock('@/server/modules/budget/infra/default-deps', () => ({ getPlanDeps: () => ({}) }))
vi.mock('@/server/modules/recurring/infra/insight-deps', () => ({
  getRecurrenceInsightDeps: () => ({}),
}))

import { formFromSuggestion } from '@/components/planejar/recorrencias/prefill'
import {
  RecurrencesView,
  type RecurrencesViewProps,
} from '@/components/planejar/recorrencias/recurrences-view'
import { SuggestionsSection } from '@/components/planejar/recorrencias/suggestions-section'
import { buildRecurringBody } from '@/components/planejar/recurring-form'
import { RecurringForm } from '@/components/planejar/recurring-sheet'
import RecorrenciasPage from './recorrencias/page'

/** O formato de moeda usa espaço não separável entre `R$` e o número. */
const brl = (value: string) => `R$${String.fromCharCode(160)}${value}`

// Dados fictícios.
const group = (itens: RecurrenceOverviewResult['fixas']['itens'] = []) => {
  const totalCents = itens.reduce((sum, item) => sum + item.valorCents, 0)
  return { totalCents, pagoCents: 0, faltaCents: totalCents, itens }
}

const item = (
  overrides: Partial<RecurrenceOverviewResult['fixas']['itens'][number]>,
): RecurrenceOverviewResult['fixas']['itens'][number] => ({
  id: 'sintetico-item',
  grupo: 'fixas',
  nome: 'sintetico-assinatura',
  valorCents: 4_000,
  data: '2026-12-10',
  contaId: 'sintetico-conta',
  conta: 'sintetico-banco',
  situacao: 'prevista',
  serieId: 'sintetico-serie',
  transacaoId: null,
  parcela: null,
  ...overrides,
})

const overview: RecurrenceOverviewResult = {
  hoje: '2026-12-20',
  ciclo: { inicio: '2026-12-01', fim: '2026-12-31' },
  fixas: group([item({})]),
  parcelasDeCartao: group([
    item({
      id: 'sintetico-p',
      grupo: 'parcelasDeCartao',
      nome: 'sintetico-loja',
      valorCents: 12_000,
      serieId: null,
      situacao: 'paga',
      parcela: { numero: 2, total: 3, mesFinal: '2027-01' },
    }),
  ]),
  emprestimos: group(),
  repasses: group([
    item({
      id: 'sintetico-r',
      grupo: 'repasses',
      nome: 'sintetico-repasse',
      valorCents: 77_700,
      serieId: null,
      situacao: 'atrasada',
    }),
  ]),
  totalDeGastos: { totalCents: 16_000, pagoCents: 12_000, faltaCents: 4_000 },
  atrasadosAnteriores: { totalCents: 0, itens: [] },
  pesoPorMes: [
    {
      mes: '2026-12',
      fixasCents: 4_000,
      parcelasCents: 12_000,
      emprestimosCents: 0,
      totalCents: 16_000,
    },
  ],
  terminos: [
    {
      tipo: 'parcela',
      id: 'sintetico-compra',
      nome: 'sintetico-loja',
      mesFinal: '2027-01',
      liberaPorMesCents: 12_000,
      parcelasRestantes: 2,
    },
  ],
  oQueFaltaPagarCents: 4_000,
  sugestoesCount: 1,
}

const healthOf = (
  overrides: Partial<RecurrenceHealthResult['recorrencias'][number]>,
): RecurrenceHealthResult['recorrencias'][number] => ({
  serieId: 'sintetico-serie',
  nome: 'sintetico-assinatura',
  tipo: 'SUBSCRIPTION',
  contaId: 'sintetico-conta',
  conta: 'sintetico-banco',
  periodicidade: 'mensal',
  situacao: 'mudou-de-valor',
  valorCadastradoCents: 3_000,
  dataPrevista: '2026-12-10',
  ultimaOcorrencia: null,
  mudanca: { antigoCents: 3_000, novoCents: 4_000 },
  dadosAte: '2026-12-19',
  ...overrides,
})

const health: RecurrenceHealthResult = {
  hoje: '2026-12-20',
  recorrencias: [
    healthOf({}),
    healthOf({ serieId: 's2', nome: 'sintetico-parada', situacao: 'parou', mudanca: null }),
    healthOf({ serieId: 's3', nome: 'sintetico-semdados', situacao: 'sem-dados', mudanca: null }),
    // Renda não entra nesta tela.
    healthOf({ serieId: 's4', nome: 'sintetico-renda', tipo: 'INCOME', situacao: 'parou' }),
  ],
}

const suggestion: SuggestionView = {
  chave: 'sintetico-chave',
  chaves: ['sintetico-chave'],
  nome: 'sintetico-streaming',
  contaId: 'sintetico-conta',
  conta: 'sintetico-banco',
  estabelecimentoId: null,
  valorTipicoCents: 2_990,
  diaTipico: 15,
  periodicidade: 'mensal',
  mesAnual: null,
  ocorrencias: [
    { id: 't1', data: '2026-10-15', valorCents: 2_990 },
    { id: 't2', data: '2026-11-15', valorCents: 2_990 },
    { id: 't3', data: '2026-12-15', valorCents: 2_990 },
  ],
  categoriaId: 'sintetico-cat',
  categoria: 'sintetico-lazer',
  vinculos: { seriesIds: [], emprestimo: false, parcelaDeCartao: false },
}

const suggestions: SuggestRecurrencesResult = {
  hoje: '2026-12-20',
  sugestoes: [suggestion],
  jaCadastradas: [
    {
      ...suggestion,
      chave: 'sintetico-conhecida',
      nome: 'sintetico-conhecida',
      casouCom: { motivo: 'serie', id: 'sintetico-serie', nome: 'sintetico-assinatura' },
    },
  ],
  dispensadas: 0,
}

const plan = {
  today: '2026-12-20',
  accounts: [{ id: 'sintetico-conta', name: 'sintetico-banco', type: 'CHECKING' }],
  categories: [{ id: 'sintetico-cat', name: 'sintetico-lazer', type: 'EXPENSE' }],
} as unknown as PlanView

const props: RecurrencesViewProps = { overview, health, suggestions, dismissed: [], plan }

const html = <P extends object>(component: (input: P) => unknown, input: P) =>
  renderToStaticMarkup(
    createElement(component as React.FC<P>, input as ComponentProps<React.FC<P>>),
  )

describe('tela Recorrências (SSR)', () => {
  it('mostra os blocos na ordem, com os números recebidos', () => {
    const out = html(RecurrencesView, props)
    const positions = ['falta pagar', 'Sugestões (1)', 'Por recorrência', 'Peso por mês'].map(
      (text) => out.indexOf(text),
    )
    expect(positions.every((index) => index >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    for (const value of ['40,00', '160,00', '120,00', '777,00']) {
      expect(out).toContain(brl(value))
    }
    expect(out).toContain('Parcela 2 de 3 · termina em 01/2027')
    expect(out).toContain('Quando acaba')
    expect(out).toContain('libera por mês')
  })

  it('repasses ficam em linha separada, fora do total de gastos', () => {
    const out = html(RecurrencesView, props)
    expect(out).toContain('Ficam fora do total de gastos: a compra já foi contada.')
    expect(out).not.toContain(brl('937,00'))
  })

  it('sugestões nascem recolhidas, só com o contador', () => {
    const out = html(RecurrencesView, props)
    expect(out).toMatch(/aria-expanded="false"[^>]*>(<[^>]+>)*Sugestões \(1\)/)
    expect(out).not.toContain('sintetico-streaming')
  })

  it('abertas, trazem as ações e as subseções recolhidas', () => {
    const noop = () => {}
    const out = html(SuggestionsSection, {
      result: suggestions,
      dismissed: [],
      busyKey: null,
      error: 'sintetico-erro',
      canCreate: true,
      onCreate: noop,
      onDismiss: noop,
      onUndo: noop,
      defaultOpen: true,
    })
    expect(out).toContain('Mensal, todo dia 15')
    expect(out).toContain('3 ocorrências')
    expect(out).toContain('aria-label="Criar recorrência: sintetico-streaming"')
    expect(out).toContain('aria-label="Dispensar sintetico-streaming"')
    expect(out).toContain('Dispensadas (0)')
    expect(out).toContain('Já cadastradas (1)')
    expect(out).toContain('sintetico-erro')
  })

  it('selos de saúde têm texto, valor antigo e novo, e não somem sem item no ciclo', () => {
    const out = html(RecurrencesView, props)
    expect(out).toContain('>Mudou de valor<')
    expect(out.indexOf(brl('30,00'))).toBeLessThan(out.lastIndexOf(brl('40,00')))
    expect(out).toContain('>Parou<')
    expect(out).toContain('>Sem dados<')
    expect(out).toContain('sintetico-parada')
    expect(out).not.toContain('sintetico-renda')
  })

  it('estados vazios e de erro', () => {
    const empty = html(RecurrencesView, {
      ...props,
      health: { hoje: overview.hoje, recorrencias: [] },
      overview: {
        ...overview,
        fixas: group(),
        parcelasDeCartao: group(),
        repasses: group(),
        pesoPorMes: [],
        terminos: [],
      },
    })
    expect(empty).toContain('Nada recorrente neste ciclo')
    expect(empty).toContain('Nada previsto nos próximos 12 meses')
    expect(empty).toContain('Nenhum parcelamento ou empréstimo em aberto.')

    const failed = html(RecurrencesView, {
      overview: null,
      health: null,
      suggestions: null,
      dismissed: null,
      plan: null,
    })
    expect(failed).toContain('Não foi possível carregar o resumo')
    expect(failed).toContain('Não foi possível carregar as sugestões')
  })

  it('privacidade: nenhum valor no DOM', () => {
    const out = renderToStaticMarkup(
      createElement(
        PrivacyProvider,
        { initial: { ...DEFAULT_PREFERENCES, hidden: true } } as React.ComponentProps<
          typeof PrivacyProvider
        >,
        createElement(RecurrencesView, props),
      ),
    )
    expect(out).not.toMatch(/R\$\s*-?\d/)
  })

  it('a página exige sessão', async () => {
    await expect(RecorrenciasPage()).rejects.toThrow('redirect:/login')
  })

  it('a página trata a falha das leituras com o estado de erro', async () => {
    auth.session = { userId: 'sintetico-usuario' }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      // As dependências mockadas são vazias: todas as leituras falham.
      const out = renderToStaticMarkup(await RecorrenciasPage())
      expect(out).toContain('Não foi possível carregar o resumo')
      expect(out).toContain('Tentar de novo')
      expect(log).toHaveBeenCalledWith('[recorrencias] leitura falhou:', 'TypeError')
    } finally {
      auth.session = null
    }
  })
})

describe('sugestão vira formulário preenchido', () => {
  it('mensal: começa depois da última cobrança e gera um corpo válido', () => {
    const form = formFromSuggestion(suggestion, plan)
    expect(form).toMatchObject({
      name: 'sintetico-streaming',
      amountCents: 2_990,
      accountId: 'sintetico-conta',
      categoryId: 'sintetico-cat',
      frequency: 'MONTHLY_DAY',
      dayOfMonth: '15',
      dtstart: '2026-12-20',
    })
    expect(buildRecurringBody(form).ok).toBe(true)
    const out = html(RecurringForm, {
      plan,
      initial: form,
      onSave: async () => null,
      onUpdate: async () => null,
    })
    expect(out).toContain('value="sintetico-streaming"')
  })

  it('anual vai para a próxima data; conta fora da lista fica em branco', () => {
    const form = formFromSuggestion(
      { ...suggestion, periodicidade: 'anual', mesAnual: 3, diaTipico: 10, contaId: 'outra' },
      plan,
    )
    expect(form).toMatchObject({ frequency: 'YEARLY', dtstart: '2027-03-10', accountId: '' })
  })
})
