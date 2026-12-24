import { describe, expect, it } from 'vitest'
import { computeAvailable } from './available'
import type { AvailableInput, DueItem } from './available.types'
import { resolveCycle } from './cycle'
import { BudgetError } from './errors'

/** Cenários numéricos da task FC2-F3-02 (valores fictícios, centavos). */
const out = (
  id: string,
  date: string,
  amountCents: number,
  source: DueItem['source'] = 'PLANNED_TX',
): DueItem => ({ id, source, kind: 'OUTFLOW', date, amountCents, label: id, isOverdue: false })

const income = (date: string, amountCents = 500_000, id = 'renda'): DueItem => ({
  id,
  source: 'PLANNED_TX',
  kind: 'INFLOW',
  date,
  amountCents,
  label: id,
  isOverdue: false,
})

const account = (balanceCents: number, overdraftLimitCents = 0, id = 'conta') => ({
  id,
  balanceCents,
  overdraftLimitCents,
})

const input = (overrides: Partial<AvailableInput> = {}): AvailableInput => ({
  today: '2026-10-05',
  cycle: { start: '2026-10-05', end: '2026-11-04' },
  nextIncomeDate: '2026-11-05',
  accounts: [account(100_000)],
  items: [],
  flexCents: 0,
  spentFlexCents: 0,
  cushionCents: 0,
  ...overrides,
})

const point = (result: ReturnType<typeof computeAvailable>, date: string) =>
  result.cashSeries.find((p) => p.date === date)?.balanceCents

describe('cenário A: saldo negativo com cheque especial', () => {
  const scenario = (limit: number) =>
    computeAvailable(
      input({
        today: '2026-10-20',
        accounts: [account(-30_000, limit)],
        items: [
          out('fatura', '2026-10-25', 80_000, 'STATEMENT'),
          out('fixa', '2026-10-28', 10_000),
          income('2026-11-05'),
        ],
        flexCents: 100_000,
        spentFlexCents: 30_000,
      }),
    )

  it('calcula Aperto, livre limitado pelo caixa e a série', () => {
    const result = scenario(100_000)
    expect(result.squeeze).toMatchObject({
      availableNowCents: 70_000,
      dueBeforeCents: 90_000,
      shortfallCents: 20_000,
    })
    expect(result.mode).toBe('APERTO')
    expect(result.state).toBe('hot')
    expect(result.cashEndOfCycleCents).toBe(-120_000)
    expect(result.freeCents).toBe(-120_000)
    expect(result.limitedBy).toBe('caixa')
    expect(result.cycle.daysRemaining).toBe(16)
    expect(result.perDayCents).toBe(-7_500)
    expect(result.cashSeries[0]).toMatchObject({ date: '2026-10-20', balanceCents: -30_000 })
    expect(point(result, '2026-10-25')).toBe(-110_000)
    expect(point(result, '2026-10-28')).toBe(-120_000)
    expect(point(result, '2026-11-04')).toBe(-120_000)
    expect(point(result, '2026-11-05')).toBe(380_000)
    expect(result.cashSeries).toHaveLength(17)
    expect(result.floorCents).toBe(-100_000)
    expect(result.firstBelowFloorDate).toBe('2026-10-25')
    expect(result.minBalanceCents).toBe(-120_000)
    expect(result.overdraftUse).toEqual([
      { accountId: 'conta', usedCents: 30_000, limitCents: 100_000 },
    ])
  })

  it('limite de R$ 200,00: descoberto soma à falta', () => {
    const result = scenario(20_000)
    expect(result.squeeze).toMatchObject({
      availableNowCents: -10_000,
      shortfallCents: 100_000,
    })
  })

  it('o limite nunca aumenta o caixa do ciclo nem o livre (RN-03)', () => {
    const [a, b] = [scenario(0), scenario(1_000_000)]
    expect(a.cashEndOfCycleCents).toBe(b.cashEndOfCycleCents)
    expect(a.freeCents).toBe(b.freeCents)
  })

  it('uso acima do limite fica derivável por usedCents > limitCents', () => {
    expect(scenario(20_000).overdraftUse[0]).toEqual({
      accountId: 'conta',
      usedCents: 30_000,
      limitCents: 20_000,
    })
  })
})

describe('cenário B: faturas antes da renda', () => {
  it('falta 30000 e a fatura vem primeiro na lista', () => {
    const result = computeAvailable(
      input({
        accounts: [account(50_000)],
        items: [
          out('boleto', '2026-10-30', 20_000),
          out('fatura', '2026-10-25', 60_000, 'STATEMENT'),
        ],
      }),
    )
    expect(result.squeeze).toMatchObject({
      dueBeforeCents: 80_000,
      availableNowCents: 50_000,
      shortfallCents: 30_000,
    })
    expect(result.mode).toBe('APERTO')
    expect(result.squeeze!.dueBefore.map((i) => i.id)).toEqual(['fatura', 'boleto'])
  })
})

describe('cenário C: renda recebida', () => {
  const result = computeAvailable(
    input({
      accounts: [account(500_000)],
      items: [
        out('aluguel', '2026-10-10', 150_000),
        out('fatura', '2026-10-25', 80_000, 'STATEMENT'),
        out('fixa', '2026-10-28', 10_000),
        income('2026-11-05'),
      ],
      flexCents: 150_000,
      cushionCents: 20_000,
    }),
  )

  it('modo Normal com o flex como limitante', () => {
    expect(result.mode).toBe('NORMAL')
    expect(result.squeeze).toMatchObject({ dueBeforeCents: 240_000, shortfallCents: 0 })
    expect(result.cashEndOfCycleCents).toBe(260_000)
    expect(result.cashBreakdown).toEqual({
      balanceCents: 500_000,
      inflowsCents: 0,
      statementsCents: 80_000,
      fixedCents: 160_000,
      installmentsCents: 0,
      taxCents: 0,
    })
    expect(result.freeCents).toBe(150_000)
    expect(result.limitedBy).toBe('flex')
    expect(result.cycle).toMatchObject({ daysInCycle: 31, dayIndex: 1, daysRemaining: 31 })
    expect(result.perDayCents).toBe(4_838)
    expect(result.pace).toBe(0)
    expect(result.state).toBe('calm')
  })
})

describe('cenário D: parcela atrasada', () => {
  const parcela = out('parcela', '2026-09-28', 40_000, 'LOAN_INSTALLMENT')
  const fatura = out('fatura', '2026-10-20', 70_000, 'STATEMENT')

  it('com a parcela: Aperto e atraso cai hoje na série', () => {
    const result = computeAvailable(input({ items: [fatura, parcela] }))
    expect(result.squeeze).toMatchObject({ dueBeforeCents: 110_000, shortfallCents: 10_000 })
    expect(result.mode).toBe('APERTO')
    expect(result.cashSeries[0]).toMatchObject({ date: '2026-10-05', balanceCents: 60_000 })
    expect(result.cashSeries[0]!.events[0]!.date).toBe('2026-09-28')
    expect(point(result, '2026-10-20')).toBe(-10_000)
    expect(result.floorCents).toBe(0)
    expect(result.firstBelowFloorDate).toBe('2026-10-20')
    expect(result.cashBreakdown.installmentsCents).toBe(40_000)
  })

  it('sem a parcela: Normal', () => {
    const result = computeAvailable(input({ items: [fatura] }))
    expect(result.squeeze).toMatchObject({ dueBeforeCents: 70_000, shortfallCents: 0 })
    expect(result.mode).toBe('NORMAL')
  })
})

describe('ritmo e estado', () => {
  const pace = (flexCents: number, spentFlexCents: number) =>
    computeAvailable(
      input({
        today: '2026-11-10',
        cycle: { start: '2026-11-01', end: '2026-11-30' },
        nextIncomeDate: '2026-12-01',
        accounts: [account(1_000_000)],
        flexCents,
        spentFlexCents,
      }),
    )

  it('acima do ritmo é tense; abaixo é calm; sem flex é null', () => {
    const fast = pace(90_000, 40_000)
    expect(fast.cycle).toMatchObject({ daysInCycle: 30, dayIndex: 10 })
    expect(fast.pace).toBeCloseTo(1.3333, 4)
    expect(fast.state).toBe('tense')
    const slow = pace(90_000, 20_000)
    expect(slow.pace).toBeCloseTo(0.6667, 4)
    expect(slow.state).toBe('calm')
    expect(pace(0, 0).pace).toBeNull()
  })

  it('flex estourado deixa o livre negativo e hot', () => {
    const result = pace(90_000, 95_000)
    expect(result.freeCents).toBe(-5_000)
    expect(result.state).toBe('hot')
  })

  it('trunca o R$/dia em direção a zero', () => {
    const result = pace(90_000, 90_100)
    expect(result.freeCents).toBe(-100)
    expect(result.perDayCents).toBe(-4)
    expect(Object.is(pace(90_000, 90_001).perDayCents, 0)).toBe(true)
  })
})

describe('limitante', () => {
  const free = (balance: number) =>
    computeAvailable(
      input({ accounts: [account(balance)], flexCents: 150_000, cushionCents: 10_000 }),
    )

  it('caixa menor que o flex restante', () => {
    expect(free(70_000)).toMatchObject({ freeCents: 60_000, limitedBy: 'caixa', state: 'tense' })
  })

  it('empate fica com o flex', () => {
    expect(free(160_000)).toMatchObject({ freeCents: 150_000, limitedBy: 'flex', state: 'calm' })
  })
})

describe('bordas', () => {
  it('caixa negativo sem limite entra em Aperto mesmo sem nada a vencer', () => {
    const result = computeAvailable(input({ accounts: [account(-10_000)] }))
    expect(result.squeeze).toMatchObject({ availableNowCents: -10_000, shortfallCents: 10_000 })
    expect(result.mode).toBe('APERTO')
  })

  it('último dia do ciclo divide por 1', () => {
    const result = computeAvailable(
      input({ today: '2026-11-04', flexCents: 900, accounts: [account(100_000)] }),
    )
    expect(result.cycle.daysRemaining).toBe(1)
    expect(result.perDayCents).toBe(900)
  })

  it('sem renda pendente: squeeze nulo e Normal, mesmo faltando dinheiro', () => {
    const result = computeAvailable(
      input({
        nextIncomeDate: null,
        accounts: [account(-10_000)],
        items: [out('boleto', '2026-10-10', 50_000)],
      }),
    )
    expect(result.squeeze).toBeNull()
    expect(result.mode).toBe('NORMAL')
    expect(result.cashSeries.at(-1)!.date).toBe('2026-11-04')
    expect(result.state).toBe('hot') // caixa negativo
  })

  it('item depois do fim do ciclo não entra no caixa; reembolso no ciclo aumenta', () => {
    const result = computeAvailable(
      input({
        items: [
          out('proximo', '2026-11-10', 90_000),
          income('2026-10-15', 2_500, 'reembolso'),
          income('2026-11-05'),
        ],
      }),
    )
    expect(result.cashEndOfCycleCents).toBe(102_500)
    expect(result.cashBreakdown.inflowsCents).toBe(2_500)
    expect(result.squeeze!.dueBeforeCents).toBe(0)
    expect(result.cashSeries.at(-1)!.date).toBe('2026-11-05')
  })

  it('DAS entra em taxCents', () => {
    const result = computeAvailable(input({ items: [out('das', '2026-10-20', 8_000, 'TAX')] }))
    expect(result.cashBreakdown.taxCents).toBe(8_000)
    expect(result.cashEndOfCycleCents).toBe(92_000)
  })

  it('renda vencida e pendente: só os atrasados vencem antes', () => {
    const result = computeAvailable(
      input({
        today: '2026-10-08',
        nextIncomeDate: '2026-10-05',
        items: [
          out('atrasada', '2026-10-01', 30_000),
          out('hoje', '2026-10-08', 10_000),
          out('depois', '2026-10-09', 10_000),
          income('2026-10-05'),
        ],
      }),
    )
    expect(result.squeeze!.dueBefore.map((i) => i.id)).toEqual(['atrasada'])
    expect(result.cashSeries[0]!.balanceCents).toBe(100_000 - 30_000 - 10_000 + 500_000)
    expect(result.cashSeries.at(-1)!.date).toBe('2026-11-04')
  })

  it('soma várias contas e expõe o uso do limite', () => {
    const result = computeAvailable(
      input({ accounts: [account(-5_000, 10_000, 'a'), account(20_000, 0, 'b')] }),
    )
    expect(result.cashBreakdown.balanceCents).toBe(15_000)
    expect(result.squeeze!.availableNowCents).toBe(25_000)
    expect(result.overdraftUse).toEqual([{ accountId: 'a', usedCents: 5_000, limitCents: 10_000 }])
  })

  it('o detalhamento soma exatamente o caixa e a série atravessa o ano', () => {
    const result = computeAvailable(
      input({
        today: '2026-12-28',
        cycle: resolveCycle('2026-12-28', { mode: 'INCOME_CYCLE', payDay: 5 }),
        nextIncomeDate: '2027-01-05',
        items: [out('x', '2026-12-30', 1_000), out('y', '2027-01-02', 2_000, 'TAX')],
      }),
    )
    const b = result.cashBreakdown
    expect(result.cashEndOfCycleCents).toBe(
      b.balanceCents +
        b.inflowsCents -
        b.statementsCents -
        b.fixedCents -
        b.installmentsCents -
        b.taxCents,
    )
    expect(result.cashSeries).toHaveLength(9)
    expect(point(result, '2027-01-02')).toBe(97_000)
  })

  it.each([
    ['data inválida', { today: '2026-02-30' }],
    ['renda em formato errado', { nextIncomeDate: '05/11/2026' }],
    ['flex fracionário', { flexCents: 1.5 }],
    ['saldo não inteiro', { accounts: [account(Number.NaN)] }],
    ['item negativo', { items: [out('x', '2026-10-10', -1)] }],
  ])('recusa %s', (_, overrides) => {
    expect(() => computeAvailable(input(overrides))).toThrow(BudgetError)
  })
})

describe('ciclo (CA-06)', () => {
  const cycle = (today: string, payDay: number) =>
    resolveCycle(today, { mode: 'INCOME_CYCLE', payDay })

  it('cobre pagamento hoje, véspera, mês curto e mês calendário', () => {
    expect(cycle('2026-10-05', 5)).toMatchObject({
      start: '2026-10-05',
      end: '2026-11-04',
      dayIndex: 1,
    })
    expect(cycle('2026-10-04', 5)).toMatchObject({
      start: '2026-09-05',
      end: '2026-10-04',
      daysRemaining: 1,
    })
    expect(cycle('2026-02-10', 31)).toMatchObject({ start: '2026-01-31', end: '2026-02-27' })
    expect(resolveCycle('2028-02-10', { mode: 'CALENDAR_MONTH' })).toMatchObject({
      start: '2028-02-01',
      end: '2028-02-29',
    })
  })
})
