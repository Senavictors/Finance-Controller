import { describe, expect, it } from 'vitest'
import { watchlistsFromLines } from './buckets'
import { computeFlex } from './flex'
import { computeLimits, uncoveredLimitsCents, type LimitsInput } from './limits'
import type { BudgetBucket, FlexInputTx } from './types'

// Dados fictícios. Ciclo de 31 dias; 20/10/2026 é o dia 16.
const CYCLE = { start: '2026-10-05', end: '2026-11-04' }
const TODAY = '2026-10-20'

type Category = { id: string; parentId: string | null; key?: string }
type Line = LimitsInput['lines'][number]

const cat = (id: string, parentId: string | null = null): Category => ({ id, parentId, key: id })

const CATEGORIES = [
  cat('transporte'),
  cat('app-taxi', 'transporte'),
  cat('alimentacao-fora'),
  cat('restaurantes', 'alimentacao-fora'),
  cat('lazer'),
  cat('mercado'),
]

const line = (
  categoryId: string | null,
  plannedCents: number,
  extra: Partial<Line> = {},
): Line => ({
  id: `l-${categoryId ?? 'livre'}`,
  bucket: 'FLEX',
  categoryId,
  label: `Linha ${categoryId ?? 'livre'}`,
  plannedCents,
  ...extra,
})

let sequence = 0
const tx = (
  categoryId: string | null,
  amountCents: number,
  extra: Partial<FlexInputTx> = {},
): FlexInputTx => ({
  id: `t${++sequence}`,
  date: '2026-10-10',
  amountCents,
  categoryId,
  excludeFromBudget: false,
  kind: 'EXPENSE',
  status: 'CLEARED',
  ...extra,
})

interface Scenario {
  flexCents?: number
  lines?: Line[]
  transactions?: FlexInputTx[]
  categories?: Category[]
  /** Categorias fora do balde FLEX. */
  notFlex?: string[]
  today?: string
  cycle?: { start: string; end: string }
}

function run({
  flexCents = 300_000,
  lines = [],
  transactions = [],
  categories = CATEGORIES,
  notFlex = [],
  today = TODAY,
  cycle = CYCLE,
}: Scenario) {
  const flex = computeFlex({
    today,
    cycle,
    flexCents,
    flexCategoryIds: categories.map((c) => c.id).filter((id) => !notFlex.includes(id)),
    watchlists: watchlistsFromLines(categories, lines),
    transactions,
  })
  const limits = computeLimits({ today, cycle, categories, lines, flex })
  const item = (key: string) => limits.items.find((entry) => entry.key === key)
  return {
    flex,
    limits,
    of: (categoryId: string) => item(`line:l-${categoryId}`)!,
    rest: () => item('rest')!,
    keys: limits.items.map((entry) => entry.key),
  }
}

const REFERENCE_LINES = [
  line('transporte', 60_000, { label: 'Transporte' }),
  line('alimentacao-fora', 90_000, { label: 'Comida fora' }),
  line('restaurantes', 40_000, { label: 'Restaurantes' }),
]
const REFERENCE_TXS = [
  tx('transporte', 35_500),
  tx('restaurantes', 38_000),
  tx('alimentacao-fora', 32_000),
  tx('mercado', 70_000),
]

describe('computeLimits: exemplo de referência', () => {
  const result = run({ lines: REFERENCE_LINES, transactions: REFERENCE_TXS })

  it.each([
    ['line:l-transporte', 'Transporte', 60_000, 35_500, 24_500, 'OK'],
    ['line:l-alimentacao-fora', 'Comida fora', 90_000, 70_000, 20_000, 'OK'],
    ['line:l-restaurantes', 'Restaurantes', 40_000, 38_000, 2_000, 'WARN'],
    ['rest', 'Lazer e outros', 150_000, 70_000, 80_000, 'OK'],
  ])('%s', (key, label, limitCents, spentCents, remainingCents, status) => {
    expect(result.limits.items.find((item) => item.key === key)).toMatchObject({
      label,
      limitCents,
      spentCents,
      remainingCents,
      availableCents: remainingCents,
      status,
    })
  })

  it('totais, ordem, parentesco, ritmo e ideal de hoje', () => {
    expect(result.keys).toEqual([
      'line:l-transporte',
      'line:l-alimentacao-fora',
      'line:l-restaurantes',
      'rest',
    ])
    expect(result.limits).toMatchObject({ allocatedCents: 150_000, overAllocatedCents: 0 })
    expect(result.flex).toMatchObject({ spentCents: 175_500, remainingCents: 124_500 })
    expect(result.of('restaurantes').parentKey).toBe('line:l-alimentacao-fora')
    expect(result.of('transporte')).toMatchObject({
      kind: 'CATEGORY',
      lineId: 'l-transporte',
      categoryId: 'transporte',
      parentKey: null,
      pct: (35_500 * 100) / 60_000,
      pace: (35_500 * 31) / (60_000 * 16),
      idealSpentTodayCents: Math.floor((60_000 * 16) / 31),
    })
    expect(result.rest()).toMatchObject({ kind: 'REST', lineId: null, categoryId: null })
    expect(result.rest().pace).toBeLessThan(1)
    expect(result.limits.restCategories).toEqual([{ categoryId: 'mercado', spentCents: 70_000 }])
  })

  it('churrasco em lazer muda só o restante (RN-09)', () => {
    const after = run({
      lines: REFERENCE_LINES,
      transactions: [...REFERENCE_TXS, tx('lazer', 12_000)],
    })
    expect(after.limits.items.slice(0, 3)).toEqual(result.limits.items.slice(0, 3))
    expect(after.rest()).toMatchObject({ spentCents: 82_000, remainingCents: 68_000 })
    expect(after.limits.restCategories).toEqual([
      { categoryId: 'mercado', spentCents: 70_000 },
      { categoryId: 'lazer', spentCents: 12_000 },
    ])
  })

  it('com o livre em 90.000 faltam 34.500; sem falta quando o livre é o do Flex', () => {
    expect(uncoveredLimitsCents(result.limits, 90_000)).toBe(34_500)
    expect(uncoveredLimitsCents(result.limits, 124_500)).toBe(0)
    expect(uncoveredLimitsCents(result.limits, -5_000)).toBe(124_500)
  })
})

describe('computeLimits: hierarquia', () => {
  const DEEP = [cat('a'), cat('b', 'a'), cat('c', 'b')]

  it('linha só na subcategoria é limite principal', () => {
    const { of, limits } = run({ lines: [line('app-taxi', 10_000)] })
    expect(of('app-taxi').parentKey).toBeNull()
    expect(limits.allocatedCents).toBe(10_000)
  })

  it('três níveis: cada um aponta o ancestral mais próximo e só a raiz reserva', () => {
    const { of, limits, keys, rest } = run({
      categories: DEEP,
      lines: [line('c', 10_000), line('a', 50_000), line('b', 30_000)],
      transactions: [tx('c', 4_000), tx('b', 1_000), tx('a', 500)],
    })
    expect(keys).toEqual(['line:l-a', 'line:l-b', 'line:l-c', 'rest'])
    expect(of('b').parentKey).toBe('line:l-a')
    expect(of('c').parentKey).toBe('line:l-b')
    expect([of('a').spentCents, of('b').spentCents, of('c').spentCents]).toEqual([
      5_500, 5_000, 4_000,
    ])
    expect(limits.allocatedCents).toBe(50_000)
    expect(rest().spentCents).toBe(0)
  })

  it('linha FIXED no meio não é limite e a filha FLEX fica dentro do avô', () => {
    const { of, keys } = run({
      categories: DEEP,
      lines: [line('a', 50_000), line('b', 30_000, { bucket: 'FIXED' }), line('c', 10_000)],
      notFlex: ['b'],
      transactions: [tx('b', 9_000), tx('c', 2_000)],
    })
    expect(keys).toEqual(['line:l-a', 'line:l-c', 'rest'])
    expect(of('c').parentKey).toBe('line:l-a')
    expect(of('a').spentCents).toBe(2_000)
  })

  it('mãe com valor zero não é limite e a filha vira principal', () => {
    const { of, keys, rest } = run({
      lines: [line('transporte', 0), line('app-taxi', 10_000)],
      transactions: [tx('transporte', 700), tx('app-taxi', 300)],
    })
    expect(keys).toEqual(['line:l-app-taxi', 'rest'])
    expect(of('app-taxi').parentKey).toBeNull()
    expect(rest().spentCents).toBe(700)
  })

  it('mãe estourada: o sublimite com saldo fica com availableCents negativo', () => {
    const { of } = run({
      lines: [line('transporte', 10_000), line('app-taxi', 30_000)],
      transactions: [tx('transporte', 9_000), tx('app-taxi', 4_000)],
    })
    expect(of('transporte')).toMatchObject({ remainingCents: -3_000, status: 'OVER' })
    expect(of('app-taxi')).toMatchObject({ remainingCents: 26_000, availableCents: -3_000 })
  })

  it('o availableCents desce por todos os níveis', () => {
    const { of } = run({
      categories: DEEP,
      lines: [line('a', 5_000), line('b', 30_000), line('c', 20_000)],
    })
    expect(of('c').availableCents).toBe(5_000)
  })
})

describe('computeLimits: Flex e linhas', () => {
  it('Flex zero: não há rest, restCategories vazio nem excesso', () => {
    const { keys, limits } = run({
      flexCents: 0,
      lines: REFERENCE_LINES,
      transactions: REFERENCE_TXS,
    })
    expect(keys).not.toContain('rest')
    expect(limits).toMatchObject({
      allocatedCents: 150_000,
      overAllocatedCents: 0,
      restCategories: [],
    })
  })

  it('Flex menor que a soma das linhas: excesso avisado e rest com limite zero', () => {
    const { limits, rest } = run({
      flexCents: 100_000,
      lines: REFERENCE_LINES,
      transactions: [tx('mercado', 500)],
    })
    expect(limits.overAllocatedCents).toBe(50_000)
    expect(rest()).toMatchObject({
      limitCents: 0,
      remainingCents: -500,
      pct: 0,
      pace: null,
      idealSpentTodayCents: 0,
      status: 'OVER',
    })
  })

  it('nenhuma linha FLEX: rest é o Flex inteiro; linha sem categoria segue dentro dele', () => {
    const lines = [
      line(null, 40_000),
      line('mercado', 9_000, { bucket: 'FIXED' }),
      line('lazer', 120_000, { bucket: 'NON_MONTHLY' }),
    ]
    const { keys, rest, limits } = run({ lines, notFlex: ['mercado', 'lazer'] })
    expect(keys).toEqual(['rest'])
    expect(rest()).toMatchObject({ limitCents: 300_000, label: 'Lazer e outros', status: 'OK' })
    expect(limits.allocatedCents).toBe(0)
  })

  it('com linha na categoria lazer, o restante vira "Outros gastos" (RN-05)', () => {
    expect(run({ lines: [line('lazer', 10_000)] }).rest().label).toBe('Outros gastos')
    expect(run({ lines: [line('lazer', 0)] }).rest().label).toBe('Lazer e outros')
  })

  it('sem categoria e categoria arquivada ou apagada contam em rest', () => {
    // A aplicação já troca categoria apagada por "sem categoria" antes de `computeFlex`.
    const { rest, limits } = run({
      categories: [...CATEGORIES, cat('arquivada')],
      lines: [line('transporte', 10_000)],
      transactions: [tx(null, 1_000), tx('arquivada', 2_000)],
    })
    expect(rest().spentCents).toBe(3_000)
    expect(limits.restCategories).toEqual([
      { categoryId: 'arquivada', spentCents: 2_000 },
      { categoryId: null, spentCents: 1_000 },
    ])
  })

  it('estorno maior que o gasto deixa gasto negativo e restante acima do limite', () => {
    const { of, rest } = run({
      lines: [line('transporte', 10_000)],
      transactions: [tx('transporte', 1_000), tx('transporte', -3_000), tx('mercado', -500)],
    })
    expect(of('transporte')).toMatchObject({
      spentCents: -2_000,
      remainingCents: 12_000,
      status: 'OK',
    })
    expect(of('transporte').pace).toBeLessThan(0)
    expect(rest()).toMatchObject({ spentCents: -500, remainingCents: 290_500 })
  })

  it('previsto, fora do orçamento, categoria FIXED e fora do ciclo não mexem', () => {
    const { of, rest, limits } = run({
      lines: [line('transporte', 10_000), line('mercado', 5_000, { bucket: 'FIXED' })],
      notFlex: ['mercado'],
      transactions: [
        tx('transporte', 100, { status: 'PLANNED' }),
        tx('transporte', 200, { excludeFromBudget: true }),
        tx('mercado', 300),
        tx('transporte', 400, { date: '2026-10-04' }),
        tx('lazer', 500, { kind: 'TRANSFER' }),
      ],
    })
    expect(of('transporte').spentCents).toBe(0)
    expect(rest()).toMatchObject({ spentCents: 0, limitCents: 290_000 })
    expect(limits.restCategories).toEqual([])
  })

  it('limite exato: "atingido" é OVER com restante zero', () => {
    const { of } = run({
      lines: [line('transporte', 1_000)],
      transactions: [tx('transporte', 1_000)],
    })
    expect(of('transporte')).toMatchObject({ remainingCents: 0, pct: 100, status: 'OVER' })
  })

  it('ciclo que vira o ano: primeiro e último dia', () => {
    const cycle = { start: '2026-12-05', end: '2027-01-04' }
    const lines = [line('transporte', 31_000)]
    const transactions = [tx('transporte', 3_100, { date: '2026-12-05' })]
    const first = run({ lines, transactions, cycle, today: '2026-12-05' }).of('transporte')
    expect(first).toMatchObject({ idealSpentTodayCents: 1_000, pace: (3_100 * 31) / 31_000 })
    const last = run({ lines, transactions, cycle, today: '2027-01-04' }).of('transporte')
    expect(last).toMatchObject({ idealSpentTodayCents: 31_000, pace: 0.1 })
  })
})

describe('computeLimits: fechamento ao centavo (RN-10)', () => {
  /** Gerador determinístico (mulberry32): as combinações são sempre as mesmas. */
  function random(seed: number) {
    let state = seed
    return (max: number) => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return (((t ^ (t >>> 14)) >>> 0) % (max + 1)) | 0
    }
  }

  it('2.000 combinações de árvore, linhas e gastos', () => {
    let closed = 0
    let exceeded = 0
    for (let seed = 1; seed <= 2_000; seed += 1) {
      const pick = random(seed)
      const categories: Category[] = []
      for (let index = 0; index < 2 + pick(7); index += 1) {
        const parent = index === 0 || pick(2) === 0 ? null : `c${pick(index - 1)}`
        categories.push(cat(`c${index}`, parent))
      }
      const buckets: BudgetBucket[] = ['FLEX', 'FLEX', 'FLEX', 'FIXED', 'NON_MONTHLY']
      const lines = categories
        .filter(() => pick(1) === 0)
        .map((c) => line(c.id, pick(3) === 0 ? 0 : pick(80_000), { bucket: buckets[pick(4)] }))
      const notFlex = categories
        .map((c) => c.id)
        .filter((id) => lines.some((l) => l.categoryId === id && l.bucket !== 'FLEX'))
      const transactions = Array.from({ length: pick(15) }, () => {
        const index = pick(categories.length)
        return tx(categories[index]?.id ?? null, pick(60_000) - 10_000)
      })
      const flexCents = pick(5) === 0 ? 0 : pick(400_000) + 1
      const { flex, limits } = run({ flexCents, categories, lines, notFlex, transactions })

      const top = limits.items.filter((item) => item.parentKey === null)
      for (const item of limits.items) {
        expect(Number.isSafeInteger(item.remainingCents)).toBe(true)
        expect(item.remainingCents).toBe(item.limitCents - item.spentCents)
        expect(item.availableCents).toBeLessThanOrEqual(item.remainingCents)
      }
      // Toda watchlist aparece uma vez, com o mesmo gasto e situação.
      expect(limits.items.filter((item) => item.kind === 'CATEGORY')).toHaveLength(
        flex.watch.length,
      )
      for (const watch of flex.watch) {
        expect(limits.items.find((item) => item.categoryId === watch.categoryId)).toMatchObject({
          spentCents: watch.spentCents,
          status: watch.status,
        })
      }
      if (flexCents === 0) continue
      const remaining = top.reduce((sum, item) => sum + item.remainingCents, 0)
      expect(remaining).toBe(flex.remainingCents + limits.overAllocatedCents)
      expect(limits.restCategories.reduce((sum, item) => sum + item.spentCents, 0)).toBe(
        limits.items.at(-1)!.spentCents,
      )
      if (limits.overAllocatedCents === 0) closed += 1
      else exceeded += 1
    }
    // As duas situações foram de fato exercitadas.
    expect(closed).toBeGreaterThan(500)
    expect(exceeded).toBeGreaterThan(50)
  })
})
