import { describe, expect, it } from 'vitest'
import { calendarDayInZone, cyclePosition } from '@/server/modules/budget/domain/cycle'
import type { BudgetLedgerRow } from '@/server/modules/budget/domain/ledger-rows'
import {
  computeTransportOverview,
  type TransportIncomeRule,
  type TransportLine,
  type TransportOverviewInput,
} from './overview'

const TODAY = '2026-10-20'
const CYCLE = { start: '2026-10-05', end: '2026-11-04' }

const category = (id: string, parentId: string | null = null) => ({ id, key: id, parentId })
const CATEGORIES = [
  category('transporte'),
  category('app-taxi', 'transporte'),
  category('arquivada', 'transporte'),
  category('ipva-licenciamento', 'transporte'),
  category('ipva-filha', 'ipva-licenciamento'),
  category('mercado'),
]

const line = (
  categoryId: string,
  plannedCents: number,
  bucket: TransportLine['bucket'] = 'FLEX',
): TransportLine => ({ bucket, categoryId, plannedCents, cyclePlannedCents: plannedCents })

const rule = (extra: Partial<TransportIncomeRule> = {}): TransportIncomeRule => ({
  perDayCents: 1_000,
  weekdays: [1, 2, 3, 4, 5],
  extraDaysOff: [],
  attendanceOverrides: {},
  startDate: '2026-01-01',
  endDate: null,
  ...extra,
})

let sequence = 0
const ride = (
  date: string,
  cents: number,
  tags: string[] = [],
  extra: Partial<BudgetLedgerRow> = {},
): BudgetLedgerRow => ({
  id: `t${String(++sequence).padStart(4, '0')}`,
  date,
  amount: -cents,
  categoryId: 'app-taxi',
  kind: 'EXPENSE',
  status: 'CLEARED',
  excludeFromBudget: false,
  refundOf: null,
  description: 'Corrida Exemplo',
  tags,
  ...extra,
})

/** Devolução ligada por `refundOfId` a `original`. */
const refundFor = (
  original: BudgetLedgerRow,
  date: string,
  cents: number,
  extra: Partial<BudgetLedgerRow> = {},
): BudgetLedgerRow =>
  ride(date, -cents, ['estorno'], {
    kind: 'ADJUSTMENT',
    refundOf: {
      id: original.id,
      kind: 'EXPENSE',
      excludeFromBudget: false,
      categoryId: original.categoryId,
      amount: original.amount,
      tags: original.tags,
    },
    ...extra,
  })

function compute(
  rows: BudgetLedgerRow[],
  extra: Partial<TransportOverviewInput> = {},
  today = TODAY,
) {
  const cycle = extra.cycle ?? cyclePosition(today, CYCLE)
  return computeTransportOverview({
    today,
    categories: CATEGORIES,
    lines: [line('transporte', 60_000)],
    rows,
    incomeRules: [rule()],
    ...extra,
    cycle,
  })
}

const example = () => [
  ride('2026-10-06', 25_000, ['trabalho']),
  ride('2026-10-10', 6_000, ['pessoal']),
  ride('2026-10-15', 2_000),
  ride(TODAY, 2_500, ['trabalho']),
]

describe('exemplo de referência da task', () => {
  it('dá exatamente os números da tabela', () => {
    const result = compute(example())
    expect(result).toMatchObject({
      today: TODAY,
      cycle: { ...CYCLE, dayIndex: 16, daysInCycle: 31 },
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
    })
    expect(result.items.map((item) => [item.date, item.netCents, item.suggested])).toEqual([
      [TODAY, 2_500, 'WORK'],
      ['2026-10-15', 2_000, 'WORK'],
      ['2026-10-10', 6_000, 'PERSONAL'],
      ['2026-10-06', 25_000, 'WORK'],
    ])
    expect(result.items[0]).toMatchObject({ description: 'Corrida Exemplo', purpose: 'WORK' })
  })

  it('sugestão não é finalidade: não entra na média', () => {
    const result = compute([ride('2026-10-06', 5_000)])
    expect(result.items[0]).toMatchObject({ purpose: null, suggested: 'WORK' })
    expect(result.averageWorkPerDayCents).toBeNull()
    expect(result.daysThatFit).toBeNull()
  })
})

describe('estornos (RN-05)', () => {
  it('cobrada e estornada por inteiro no mesmo dia: fora da lista, zero no total e na média', () => {
    const original = ride('2026-10-06', 3_000, ['trabalho'])
    const result = compute([original, refundFor(original, '2026-10-06', 3_000)])
    expect(result).toMatchObject({
      spentCents: 0,
      items: [],
      averageWorkPerDayCents: null,
      byPurpose: { workCents: 0, personalCents: 0, unmarkedCents: 0 },
    })
  })

  it('estorno posterior de gasto de antes abate também na média', () => {
    const original = ride('2026-10-06', 3_000, ['trabalho'])
    const result = compute([original, refundFor(original, TODAY, 3_000)])
    expect(result).toMatchObject({ spentCents: 0, spentTodayCents: -3_000, items: [] })
    expect(result.averageWorkPerDayCents).toBeNull()
  })

  it('parcial ligado: a parte herda a finalidade do gasto e a sobra usa as próprias tags', () => {
    const original = ride('2026-10-06', 3_000, ['trabalho'])
    const back = refundFor(original, '2026-10-07', 4_000)
    const result = compute([original, back])
    expect(result.byPurpose).toEqual({ workCents: 0, personalCents: 0, unmarkedCents: -1_000 })
    expect(result.items).toEqual([expect.objectContaining({ id: back.id, netCents: -1_000 })])

    const partial = compute([original, refundFor(original, '2026-10-07', 1_200)])
    expect(partial.items).toEqual([
      expect.objectContaining({ id: original.id, netCents: 1_800, purpose: 'WORK' }),
    ])
  })

  it('reembolso dividido entre transporte e outra categoria: só a parte de transporte entra', () => {
    const original = ride('2026-10-06', 3_000, ['pessoal'])
    const market = ride('2026-10-06', 5_000, [], { categoryId: 'mercado' })
    const part = (expense: BudgetLedgerRow, amountCents: number) => ({
      expenseId: expense.id,
      amountCents,
      expense: {
        kind: 'EXPENSE' as const,
        excludeFromBudget: false,
        categoryId: expense.categoryId,
        tags: expense.tags,
      },
    })
    const back = ride('2026-10-08', -4_000, ['estorno', 'pix'], {
      kind: 'INCOME',
      categoryId: null,
      allocations: [part(original, 1_000), part(market, 3_000)],
    })
    const result = compute([original, market, back])
    expect(result.spentCents).toBe(2_000)
    expect(result.byPurpose.personalCents).toBe(2_000)
    expect(result.items).toHaveLength(1)
  })

  it('sem vínculo: aparece na lista, negativo, e pode ter finalidade', () => {
    const loose = (tags: string[]) =>
      ride('2026-10-08', -700, ['estorno', ...tags], { kind: 'ADJUSTMENT' })
    const result = compute([ride('2026-10-06', 2_000), loose([])])
    expect(result.spentCents).toBe(1_300)
    expect(result.pendingCount).toBe(2)
    expect(result.items[0]).toMatchObject({ netCents: -700, purpose: null })
    expect(compute([loose(['trabalho'])]).byPurpose.workCents).toBe(-700)
  })

  it('estorno deste ciclo de gasto do anterior: entra com a finalidade do original, sem item', () => {
    const before = ride('2026-09-30', 3_000, ['trabalho'])
    const result = compute([refundFor(before, '2026-10-06', 1_000)])
    expect(result).toMatchObject({
      spentCents: -1_000,
      byPurpose: { workCents: -1_000, personalCents: 0, unmarkedCents: 0 },
      items: [],
      pendingCount: 0,
      isPartial: false,
      averageWorkPerDayCents: null,
    })
  })
})

describe('o que é transporte e o teto (RN-02, RN-03)', () => {
  const rows = () => [
    ride('2026-10-06', 100, [], { categoryId: 'transporte' }),
    ride('2026-10-06', 200),
    ride('2026-10-06', 400, [], { categoryId: 'arquivada' }),
    ride('2026-10-06', 800, [], { categoryId: 'ipva-licenciamento' }),
    ride('2026-10-06', 1_600, [], { categoryId: 'ipva-filha' }),
    ride('2026-10-06', 3_200, [], { categoryId: 'mercado' }),
    ride('2026-10-06', 6_400, [], { categoryId: null }),
  ]

  it('mãe, filhas e arquivada entram; subcategoria em outro balde fica de fora', () => {
    const lines = [line('transporte', 10_000), line('ipva-licenciamento', 1, 'NON_MONTHLY')]
    expect(compute(rows(), { lines }).spentCents).toBe(700)
    expect(compute(rows()).spentCents).toBe(3_100)
  })

  it('fora do orçamento, previsto, outro tipo e fora do ciclo não entram', () => {
    const result = compute([
      ride('2026-10-06', 100, [], { excludeFromBudget: true }),
      ride('2026-10-06', 200, [], { status: 'PLANNED' }),
      ride('2026-10-06', 400, [], { kind: 'FEE' }),
      ride('2026-10-04', 800),
      ride('2026-11-05', 1_600),
    ])
    expect(result.spentCents).toBe(0)
  })

  it('sem linha, teto zero ou linha só em subcategoria: sem teto', () => {
    for (const lines of [[], [line('transporte', 0)], [line('app-taxi', 5_000)]]) {
      expect(compute(example(), { lines })).toMatchObject({
        limitCents: null,
        status: null,
        remainingCents: null,
        allowancePerDayCents: null,
        daysThatFit: null,
        spentCents: 35_500,
        averageWorkPerDayCents: 2_500,
      })
    }
  })

  it('usa o peso da linha no ciclo', () => {
    const lines = [{ ...line('transporte', 120_000, 'NON_MONTHLY'), cyclePlannedCents: 10_000 }]
    expect(compute([], { lines }).limitCents).toBe(10_000)
  })

  it('sem a categoria transporte não conta nada', () => {
    expect(compute(example(), { categories: [category('mercado')] })).toMatchObject({
      spentCents: 0,
      limitCents: null,
    })
  })

  it('teto estourado: resta negativo e zero por dia', () => {
    const result = compute([ride('2026-10-06', 70_000, ['trabalho'])])
    expect(result).toMatchObject({
      status: 'OVER',
      remainingCents: -10_000,
      allowancePerDayCents: 0,
      daysThatFit: 0,
    })
    expect(compute([ride('2026-10-06', 48_000)]).status).toBe('WARN')
  })
})

describe('dias presenciais e por dia (RN-06 a RN-08)', () => {
  it('sem regra, ou regra sem valor por dia: nada por dia e sem sugestão', () => {
    for (const incomeRules of [[], [rule({ perDayCents: 0 })]]) {
      const result = compute(example(), { incomeRules })
      expect(result).toMatchObject({
        days: null,
        allowancePerDayCents: null,
        averageWorkPerDayCents: null,
        daysThatFit: null,
      })
      expect(result.items.every((item) => item.suggested === null)).toBe(true)
    }
  })

  it('hoje não presencial: base é o teto menos o gasto total, de amanhã em diante', () => {
    // 18/10/2026 é domingo; restam 13 dias úteis até 04/11, sem o feriado de 02/11.
    const result = compute([ride('2026-10-18', 2_000)], {}, '2026-10-18')
    expect(result.days).toEqual({
      total: 21,
      elapsed: 9,
      remaining: 12,
      isTodayPresential: false,
    })
    expect(result.allowancePerDayCents).toBe(Math.floor(58_000 / 12))
  })

  it('primeiro e último dia do ciclo', () => {
    expect(compute([], {}, '2026-10-05').days).toMatchObject({ elapsed: 0, remaining: 21 })
    expect(compute([], {}, '2026-10-05').averageWorkPerDayCents).toBeNull()
    const last = compute([ride('2026-10-06', 1_000, ['trabalho'])], {}, '2026-11-04')
    expect(last.days).toMatchObject({ elapsed: 20, remaining: 1 })
    expect(last.allowancePerDayCents).toBe(59_000)
  })

  it('nenhum dia que falta: sem valor por dia e nenhum dia cabe', () => {
    const incomeRules = [rule({ extraDaysOff: ['2026-11-04'] })]
    const result = compute([ride('2026-10-06', 1_000, ['trabalho'])], { incomeRules }, '2026-11-04')
    expect(result.days?.remaining).toBe(0)
    expect(result.allowancePerDayCents).toBeNull()
    expect(result.daysThatFit).toBe(0)
  })

  it('média arredondada a zero não divide', () => {
    const result = compute([ride('2026-10-06', 5, ['trabalho'])])
    expect(result).toMatchObject({ averageWorkPerDayCents: 0, daysThatFit: null })
  })

  it('folga e ajustes: true inclui sábado, false tira dia útil', () => {
    const incomeRules = [
      rule({
        extraDaysOff: ['2026-10-21'],
        attendanceOverrides: { '2026-10-24': true, '2026-10-22': false },
      }),
    ]
    const result = compute([ride('2026-10-24', 100), ride('2026-10-22', 100)], { incomeRules })
    expect(result.days?.total).toBe(20)
    expect(result.items.map((item) => item.suggested)).toEqual(['WORK', 'PERSONAL'])
  })

  it('duas regras unem as datas sem repetir', () => {
    const incomeRules = [rule(), rule({ weekdays: [5, 6] })]
    // 21 dias úteis mais os sábados do ciclo (10, 17, 24 e 31/10).
    expect(compute([], { incomeRules }).days?.total).toBe(25)
  })

  it('regra encerrada antes não entra; a que começa no meio entra com o ciclo inteiro', () => {
    expect(compute([], { incomeRules: [rule({ endDate: '2026-10-04' })] }).days).toBeNull()
    expect(compute([], { incomeRules: [rule({ startDate: '2026-11-05' })] }).days).toBeNull()
    expect(compute([], { incomeRules: [rule({ startDate: '2026-10-25' })] }).days?.total).toBe(21)
    expect(compute([], { incomeRules: [rule({ endDate: '2026-10-05' })] }).days?.total).toBe(21)
  })

  it('ciclo que vira o ano pula os feriados', () => {
    const cycle = cyclePosition('2026-12-31', { start: '2026-12-05', end: '2027-01-04' })
    const result = compute([ride('2027-01-01', 100)], { cycle }, '2026-12-31')
    expect(result.items[0]?.suggested).toBe('PERSONAL')
    // 07 a 31/12 sem o Natal (18 dias) mais 04/01/2027.
    expect(result.days).toMatchObject({ total: 19, remaining: 2 })
  })

  it('21h30 em São Paulo ainda é o mesmo dia', () => {
    const today = calendarDayInZone(new Date('2026-10-21T00:30:00.000Z'))
    expect(today).toBe(TODAY)
    expect(compute(example(), {}, today).spentTodayCents).toBe(2_500)
  })

  it('trabalho + pessoal + a marcar fecha com o total', () => {
    const original = ride('2026-10-06', 3_333, ['trabalho', 'pessoal'])
    const before = ride('2026-09-30', 900, ['pessoal'])
    const result = compute([
      ...example(),
      original,
      refundFor(original, '2026-10-07', 1_111),
      refundFor(before, '2026-10-07', 450),
    ])
    const { workCents, personalCents, unmarkedCents } = result.byPurpose
    expect(workCents + personalCents + unmarkedCents).toBe(result.spentCents)
  })
})
