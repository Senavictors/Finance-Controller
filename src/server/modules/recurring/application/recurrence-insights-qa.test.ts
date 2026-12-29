/**
 * QA da FC2-EX-24. Dados sintéticos. Os casos reproduzem os achados do parecer, já corrigidos.
 */
import { describe, expect, it } from 'vitest'

import { formFromSuggestion } from '@/components/planejar/recorrencias/prefill'
import { buildRecurringBody } from '@/components/planejar/recurring-form'
import type { PlanView } from '@/server/modules/budget'

import { detectRecurrences } from '../domain/detect-recurrences'
import { dismissSuggestion, listDismissedSuggestions, undoDismissal } from './dismiss-suggestion'
import { loanInstallment, makeDeps, monthly, series, TODAY, txn } from './insight-test-helpers'
import { recurrenceHealth } from './recurrence-health'
import { recurrenceOverview } from './recurrence-overview'
import { suggestRecurrences } from './suggest-recurrences'

const on = (day: string, cents: number, description = 'SINTETICO Stream', over = {}) =>
  ['09', '10', '11'].map((month) => txn(`2026-${month}-${day}`, cents, description, over))

/** Duas assinaturas do mesmo favorecido em faixas de valor diferentes. */
const twoPlans = () => [
  txn('2026-09-10', 3200),
  txn('2026-10-10', 3400),
  txn('2026-11-10', 3400),
  ...on('20', 3700),
]

const installment = (date: string, cents: number) =>
  txn(date, cents, 'SINTETICO Loja', {
    accountId: 'cartao',
    status: 'PENDING',
    importHash: null,
    installment: { purchaseId: 'p', number: 1, count: 2, description: 'SINTETICO Loja' },
  })

describe('QA: dispensa', () => {
  it('grava só hashes e datas', async () => {
    const { deps, state } = makeDeps({ txns: twoPlans() })
    const [first] = (await suggestRecurrences('u', deps)).sugestoes
    await dismissSuggestion('u', { chave: first!.chave }, deps)
    for (const item of state.dismissals) {
      expect(Object.keys(item).sort()).toEqual(['chave', 'chaves', 'dismissedAt'])
      for (const key of [item.chave, ...item.chaves]) expect(key).toMatch(/^[0-9a-f]{32}(-\d+)?$/)
    }
  })

  it('dispensar um plano não esconde o outro plano do mesmo favorecido', async () => {
    const { deps } = makeDeps({ txns: twoPlans() })
    const before = (await suggestRecurrences('u', deps)).sugestoes
    expect(before).toHaveLength(2)
    const cheaper = before.find((s) => s.valorTipicoCents === 3400)!
    await dismissSuggestion('u', { chave: cheaper.chave }, deps)
    expect((await suggestRecurrences('u', deps)).sugestoes.map((s) => s.valorTipicoCents)).toEqual([
      3700,
    ])
  })

  it('escondida por chave secundária continua escondida e dá para desfazer', async () => {
    const { deps, state } = makeDeps({ txns: monthly() })
    const [first] = (await suggestRecurrences('u', deps)).sugestoes
    await dismissSuggestion('u', { chave: first!.chave }, deps)
    // Histórico antigo importado depois, mais barato: muda a âncora da faixa.
    state.txns.push(txn('2026-01-05', 2700))
    const after = await suggestRecurrences('u', deps)
    expect([after.sugestoes.length, after.dispensadas]).toEqual([0, 1])
    await expect(undoDismissal('u', { chave: first!.chave }, deps)).resolves.toEqual({
      removed: true,
    })
    expect((await suggestRecurrences('u', deps)).sugestoes).toHaveLength(1)
  })

  it('a lista de dispensadas acha a sugestão escondida por chave secundária', async () => {
    const { deps, state } = makeDeps({ txns: monthly() })
    const [first] = (await suggestRecurrences('u', deps)).sugestoes
    await dismissSuggestion('u', { chave: first!.chave }, deps)
    state.txns.push(txn('2026-01-05', 2700))
    const [listed] = await listDismissedSuggestions('u', deps)
    expect(listed!.sugestao).not.toBeNull()
  })

  it('duas dispensas em paralelo ficam as duas gravadas', async () => {
    const { deps, state } = makeDeps({
      txns: [...on('05', 3000, 'SINTETICO Alfa'), ...on('20', 9000, 'SINTETICO Beta')],
    })
    const found = (await suggestRecurrences('u', deps)).sugestoes
    await Promise.all(found.map((s) => dismissSuggestion('u', { chave: s.chave }, deps)))
    expect(state.dismissals).toHaveLength(2)
  })
})

describe('QA: detecção', () => {
  it.each(['Pagamento de fatura de energia SINTETICO', 'Pix enviado - SINTETICO Aluguel'])(
    'gasto de verdade continua candidato: %s',
    (description) => {
      expect(detectRecurrences(monthly(3000, description), { today: TODAY })).toHaveLength(1)
    },
  )

  it.each(['SINTETICO ANUIDADE', 'SINTETICO encargos', 'Juros de mora SINTETICO', 'FATURA PAGA'])(
    'ruído fica fora: %s',
    (description) => {
      expect(detectRecurrences(monthly(3000, description), { today: TODAY })).toEqual([])
    },
  )

  it('estabelecimento com seis compras por mês não vira seis sugestões', () => {
    const rows = [1000, 2000, 3000, 4000, 5000, 6000].flatMap((cents, i) =>
      on(String(3 + i * 4).padStart(2, '0'), cents, 'SINTETICO Mercado'),
    )
    expect(detectRecurrences(rows, { today: TODAY })).toEqual([])
  })

  it('mesmo estabelecimento com descrições diferentes é agrupado', () => {
    const rows = ['Alfa', 'Beta', 'Gama'].map((name, i) =>
      txn(`2026-${String(9 + i).padStart(2, '0')}-10`, 3000, `SINTETICO${name}`, {
        merchantId: 'm1',
      }),
    )
    expect(detectRecurrences(rows, { today: TODAY })).toHaveLength(1)
  })
})

describe('QA: sugestão aceita não volta', () => {
  const plan = {
    today: TODAY,
    accounts: [{ id: 'conta' }],
    categories: [],
  } as unknown as PlanView

  it.each([
    ['mensal no dia 31', ['2026-08-31', '2026-10-01', '2026-10-31', '2026-11-30']],
    ['anual', ['2025-12-02', '2026-12-02']],
  ])('%s, sem estabelecimento na série', async (_label, dates) => {
    const { deps, state } = makeDeps({ txns: dates.map((date) => txn(date, 3000)) })
    const [found] = (await suggestRecurrences('u', deps)).sugestoes
    const result = buildRecurringBody(formFromSuggestion(found!, plan))
    if (!result.ok) throw new Error('corpo inválido')
    const body = result.body as { name: string; amount: number; rrule: string; dtstart: string }
    state.series.push(
      series({
        id: 'nova',
        name: body.name,
        amount: -body.amount,
        rrule: body.rrule,
        dtstart: new Date(`${body.dtstart}T12:00:00.000Z`),
      }),
    )
    const after = await suggestRecurrences('u', deps)
    expect(after.sugestoes).toEqual([])
    expect(after.jaCadastradas[0]!.casouCom.id).toBe('nova')
  })
})

describe('QA: dupla contagem e saúde', () => {
  it('pagamento de fatura no extrato não soma com o que está dentro dela', async () => {
    const { deps } = makeDeps({
      txns: [
        installment('2026-12-05', 12_000),
        txn('2026-12-12', 12_000, 'Pagamento de fatura', {
          kind: 'CARD_PAYMENT',
          counterpartAccountId: 'cartao',
        }),
      ],
      series: [series({ id: 'f', kind: 'TRANSFER', toAccountId: 'cartao', amount: -12_000 })],
    })
    const overview = await recurrenceOverview('u', deps)
    expect(overview.totalDeGastos.totalCents).toBe(12_000)
    expect(overview.repasses.itens).toEqual([])
  })

  it('série "Fatura <emissor>" não soma com as parcelas do cartão', async () => {
    const { deps } = makeDeps({
      txns: [installment('2026-12-05', 12_000)],
      series: [series({ id: 'f', kind: 'BILL', name: 'Fatura SINTETICO', amount: -12_000 })],
    })
    expect((await recurrenceOverview('u', deps)).totalDeGastos.totalCents).toBe(12_000)
  })

  const loanWorld = (amountCents: number) => ({
    loanInstallments: [loanInstallment({ amountCents })],
    series: [
      series({
        id: 'l',
        kind: 'LOAN_INSTALLMENT' as const,
        amount: -50_000,
        rrule: 'FREQ=MONTHLY;BYMONTHDAY=15',
      }),
    ],
  })

  it('empréstimo com série de mesmo valor conta uma vez', async () => {
    const { deps } = makeDeps(loanWorld(50_000))
    expect((await recurrenceOverview('u', deps)).emprestimos.totalCents).toBe(50_000)
  })

  it('empréstimo com série cadastrada e 10 centavos de diferença conta uma vez', async () => {
    const { deps } = makeDeps(loanWorld(50_010))
    expect((await recurrenceOverview('u', deps)).emprestimos.totalCents).toBe(50_010)
  })

  it('dívida com série própria não absorve a série de outro empréstimo', async () => {
    const world = loanWorld(50_000)
    const own = series({ id: 'p', kind: 'LOAN_INSTALLMENT', loanId: 'emp', amount: -50_000 })
    const { deps } = makeDeps({ ...world, series: [...world.series, own] })
    expect((await recurrenceOverview('u', deps)).emprestimos.totalCents).toBe(100_000)
  })

  it('uma parcela de dívida absorve só uma das séries parecidas', async () => {
    const world = loanWorld(50_000)
    const twin = { ...world.series[0]!, id: 'outra' }
    const { deps } = makeDeps({ ...world, series: [...world.series, twin] })
    expect((await recurrenceOverview('u', deps)).emprestimos.totalCents).toBe(100_000)
  })

  it('previsto categorizado não basta para "Fatura <emissor>" entrar nas fixas', async () => {
    const planned = txn('2026-12-10', 3000, 'Fatura SINTETICO', {
      seriesId: 'f',
      categoryId: 'cat',
      status: 'PLANNED',
      source: 'RECURRING',
      importHash: null,
    })
    const { deps } = makeDeps({
      series: [series({ id: 'f', kind: 'BILL', name: 'Fatura SINTETICO' })],
      txns: [planned],
    })
    expect((await recurrenceOverview('u', deps)).fixas.totalCents).toBe(0)
  })

  it('lançamento manual não prova que o extrato chegou: é "sem dados"', async () => {
    const { deps } = makeDeps({
      txns: [
        ...on('10', 3000, undefined, { seriesId: 's' }),
        txn('2026-12-19', 500, 'SINTETICO manual', { source: 'MANUAL', importHash: null }),
      ],
      series: [series({ id: 's' })],
    })
    expect((await recurrenceHealth('u', deps)).recorrencias[0]!.situacao).toBe('sem-dados')
  })
})
