import { describe, expect, it } from 'vitest'
import {
  buildDueItems,
  isIncomeRow,
  type DueItemSources,
  type ObligationDue,
  type PlannedRow,
  type StatementDue,
} from './due-items'

const planned = (id: string, extra: Partial<PlannedRow> = {}): PlannedRow => ({
  id,
  accountId: 'cc',
  amountCents: -10_000,
  date: '2026-10-10',
  description: id,
  occurrenceKey: null,
  series: null,
  loanLink: null,
  counterpart: null,
  ...extra,
})

const series = (extra: Partial<NonNullable<PlannedRow['series']>> = {}) => ({
  kind: 'BILL',
  loanId: null,
  incomeRuleId: null,
  dayTolerance: 3,
  ...extra,
})

const statement = (id: string, dueDate: string, extra: Partial<StatementDue> = {}) => ({
  id,
  accountId: 'cartao',
  cardName: 'Cartão fictício',
  dueDate,
  totalCents: 80_000,
  paidCents: 0,
  ...extra,
})

const obligation = (number: number, dueDate: string): ObligationDue => ({
  loanId: 'emp',
  loanName: 'Empréstimo',
  number,
  installmentCount: 12,
  dueDate,
  amountDueNowCents: 41_000,
})

const build = (sources: Partial<DueItemSources>) =>
  buildDueItems({
    today: '2026-10-05',
    horizon: '2026-11-05',
    cashAccountIds: ['cc', 'poupanca'],
    planned: [],
    statements: [],
    obligations: [],
    settled: [],
    ...sources,
  })

describe('parcela de empréstimo x previsto', () => {
  const linked = planned('p1', {
    amountCents: -40_000,
    date: '2026-10-12',
    series: series({ kind: 'LOAN_INSTALLMENT', loanId: 'emp' }),
  })

  it('conta uma vez, preferindo o previsto', () => {
    const items = build({
      planned: [linked],
      obligations: [obligation(3, '2026-10-10'), obligation(4, '2026-11-10')],
    })
    expect(items).toEqual([
      expect.objectContaining({ id: 'p1', source: 'LOAN_INSTALLMENT', amountCents: 40_000 }),
    ])
  })

  it('parcela atrasada sem previsto continua entrando', () => {
    const items = build({
      planned: [linked],
      obligations: [obligation(2, '2026-09-10'), obligation(3, '2026-10-10')],
    })
    expect(items.map((i) => [i.id, i.isOverdue])).toEqual([
      ['emp#2', true],
      ['p1', false],
    ])
    expect(items[0]!.label).toBe('Empréstimo (2/12)')
  })

  it('parcela já paga descarta o previsto que sobrou', () => {
    expect(
      build({ planned: [linked], settled: [{ loanId: 'emp', number: 3, dueDate: '2026-10-10' }] }),
    ).toEqual([])
  })

  it('vínculo direto do lançamento vence a proximidade', () => {
    const items = build({
      planned: [planned('p2', { date: '2026-10-09', loanLink: { loanId: 'emp', number: 4 } })],
      obligations: [obligation(3, '2026-10-10'), obligation(4, '2026-11-02')],
    })
    expect(items.map((i) => i.id)).toEqual(['p2', 'emp#3'])
  })

  it('previsto além do horizonte usa o vencimento da parcela', () => {
    const items = build({
      planned: [planned('p3', { date: '2026-11-08', series: series({ loanId: 'emp' }) })],
      obligations: [obligation(5, '2026-11-01')],
    })
    expect(items).toEqual([expect.objectContaining({ id: 'p3', date: '2026-11-01' })])
  })

  it('parcela além do horizonte ou zerada fica de fora', () => {
    expect(
      build({
        obligations: [
          obligation(6, '2026-11-10'),
          { ...obligation(7, '2026-10-10'), amountDueNowCents: 0, installmentCount: null },
        ],
      }),
    ).toEqual([])
  })
})

describe('faturas e pagamentos previstos', () => {
  it('entra pelo saldo a pagar e vencimento', () => {
    const items = build({
      statements: [
        statement('f1', '2026-10-25', { paidCents: 30_000 }),
        statement('paga', '2026-10-20', { paidCents: 80_000 }),
        statement('longe', '2026-11-25'),
      ],
    })
    expect(items).toEqual([
      expect.objectContaining({
        id: 'f1',
        source: 'STATEMENT',
        amountCents: 50_000,
        label: 'Fatura Cartão fictício',
      }),
    ])
  })

  it('pagamento agendado ligado à fatura não duplica e não passa do vencimento', () => {
    const items = build({
      planned: [
        planned('pg', {
          amountCents: -50_000,
          date: '2026-10-28',
          counterpart: { accountId: 'cartao', statementId: 'f1' },
        }),
      ],
      statements: [statement('f1', '2026-10-25', { paidCents: 50_000 })],
    })
    expect(items.map((i) => [i.id, i.date, i.amountCents])).toEqual([
      ['f1', '2026-10-25', 30_000],
      ['pg', '2026-10-25', 50_000],
    ])
  })

  it('pagamento estimado por série dá lugar à fatura do mês', () => {
    const estimate = (id: string, date: string) =>
      planned(id, {
        amountCents: -70_000,
        date,
        counterpart: { accountId: 'cartao', statementId: null },
      })
    const items = build({
      horizon: '2026-12-05',
      planned: [estimate('out', '2026-10-24'), estimate('nov', '2026-11-24')],
      statements: [statement('f1', '2026-10-25')],
    })
    // Outubro: a fatura. Novembro ainda não tem fatura: vale a estimativa.
    expect(items.map((i) => i.id)).toEqual(['f1', 'nov'])
  })
})

describe('transferências, renda e DAS', () => {
  it('transferência entre contas de caixa some; para investimento sai; resgate entra', () => {
    const items = build({
      planned: [
        planned('a', { counterpart: { accountId: 'poupanca', statementId: null } }),
        planned('b', { counterpart: { accountId: 'invest', statementId: null } }),
        planned('c', {
          amountCents: 5_000,
          counterpart: { accountId: 'invest', statementId: null },
        }),
        planned('d', { accountId: 'cartao' }),
      ],
    })
    expect(items.map((i) => [i.id, i.kind])).toEqual([
      ['b', 'OUTFLOW'],
      ['c', 'INFLOW'],
    ])
  })

  it('DAS vira TAX, renda vira entrada e item repetido conta uma vez', () => {
    const das = planned('das', { occurrenceKey: 'das:2026-10-20', date: '2026-10-20' })
    const tax = planned('iss', { series: series({ kind: 'TAX' }), date: '2026-10-21' })
    const renda = planned('r', {
      amountCents: 500_000,
      occurrenceKey: 'income:regra:2026-11-05',
      date: '2026-11-05',
    })
    const items = build({ planned: [das, tax, renda, renda] })
    expect(items.map((i) => [i.id, i.source, i.kind])).toEqual([
      ['das', 'TAX', 'OUTFLOW'],
      ['iss', 'TAX', 'OUTFLOW'],
      ['r', 'PLANNED_TX', 'INFLOW'],
    ])
  })

  it('identifica renda por chave, série INCOME ou regra', () => {
    const base = { amountCents: 1, occurrenceKey: null, series: null }
    expect(isIncomeRow({ ...base, occurrenceKey: 'income:r:2026-10-05' })).toBe(true)
    expect(isIncomeRow({ ...base, series: series({ kind: 'INCOME' }) })).toBe(true)
    expect(isIncomeRow({ ...base, series: series({ incomeRuleId: 'r' }) })).toBe(true)
    expect(isIncomeRow(base)).toBe(false)
    expect(isIncomeRow({ ...base, amountCents: -1, occurrenceKey: 'income:x' })).toBe(false)
  })
})

describe('dedup: casos-limite (QA)', () => {
  const loanPlanned = (id: string, date: string, loanId = 'emp') =>
    planned(id, {
      amountCents: -40_000,
      date,
      series: series({ kind: 'LOAN_INSTALLMENT', loanId }),
    })
  const cardEstimate = (id: string, date: string, statementId: string | null = null) =>
    planned(id, {
      amountCents: -70_000,
      date,
      counterpart: { accountId: 'cartao', statementId },
    })
  const ids = (items: ReturnType<typeof build>) => items.map((i) => i.id)

  it('duas parcelas em meses seguidos: cada previsto cobre a sua', () => {
    const items = build({
      horizon: '2026-12-05',
      planned: [loanPlanned('out', '2026-10-10'), loanPlanned('nov', '2026-11-10')],
      obligations: [obligation(3, '2026-10-10'), obligation(4, '2026-11-10')],
    })
    expect(ids(items)).toEqual(['out', 'nov'])
  })

  it('previsto de outro empréstimo não esconde a parcela', () => {
    const items = build({
      planned: [loanPlanned('outro', '2026-10-10', 'emp-2')],
      obligations: [obligation(3, '2026-10-10')],
    })
    expect(ids(items).sort()).toEqual(['emp#3', 'outro'])
  })

  it('entrada ligada ao empréstimo (liberação) não esconde a parcela', () => {
    const release = planned('liberacao', {
      amountCents: 900_000,
      date: '2026-10-10',
      series: series({ kind: 'INCOME', loanId: 'emp' }),
    })
    const items = build({ planned: [release], obligations: [obligation(3, '2026-10-10')] })
    expect(ids(items).sort()).toEqual(['emp#3', 'liberacao'])
  })

  it('previsto agendado depois do vencimento da parcela não adia a obrigação', () => {
    const items = build({
      planned: [loanPlanned('tarde', '2026-11-05')],
      obligations: [obligation(3, '2026-11-01')],
    })
    expect(items).toEqual([expect.objectContaining({ id: 'tarde', date: '2026-11-01' })])
  })

  it('pagamento ligado a fatura fora da leitura não é tratado como estimativa', () => {
    const items = build({
      planned: [cardEstimate('antecipado', '2026-10-24', 'fatura-distante')],
      statements: [statement('f1', '2026-10-25')],
    })
    expect(ids(items)).toEqual(['antecipado', 'f1'])
  })

  it('uma fatura absorve só uma estimativa: a mais próxima', () => {
    const items = build({
      horizon: '2026-12-15',
      planned: [cardEstimate('nov', '2026-11-10'), cardEstimate('dez', '2026-12-10')],
      statements: [statement('f-nov', '2026-11-25')],
    })
    expect(ids(items)).toEqual(['f-nov', 'dez'])
  })

  it('duas faturas próximas do mesmo cartão absorvem uma estimativa cada', () => {
    const items = build({
      planned: [cardEstimate('a', '2026-10-12'), cardEstimate('b', '2026-10-22')],
      statements: [statement('f1', '2026-10-15'), statement('f2', '2026-10-20')],
    })
    expect(ids(items)).toEqual(['f1', 'f2'])
  })
})
