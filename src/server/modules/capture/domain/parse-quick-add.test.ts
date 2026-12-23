import { describe, expect, it } from 'vitest'
import { parseQuickAdd } from './parse-quick-add'
import { CASES_ACCOUNTS, CASES_TODAY, QUICK_ADD_CASES } from './parse-quick-add.cases'
import type { Draft, ParseContext } from './types'

const ctx: ParseContext = { today: CASES_TODAY, accounts: CASES_ACCOUNTS }
const parse = (input: string, extra: Partial<ParseContext> = {}): Draft =>
  parseQuickAdd(input, { ...ctx, ...extra })
const codes = (draft: Draft) => draft.warnings.map((warning) => warning.code)

describe('tabela de casos', () => {
  it('cobre P-01 a P-98 sem buracos', () => {
    const expected = Array.from({ length: 98 }, (_, i) => `P-${String(i + 1).padStart(2, '0')}`)
    expect(QUICK_ADD_CASES.map((c) => c.id)).toEqual(expected)
  })

  it.each(QUICK_ADD_CASES)('$id: $input', ({ input, ctx: extra, expected }) => {
    const draft = parse(input, extra)
    const { warnings, candidates, confidenceBelow, ...fields } = expected
    expect(draft).toMatchObject(fields)
    // toMatchObject aceita subconjunto em arrays aninhados; listas são comparadas por inteiro.
    if (fields.tags) expect(draft.tags).toEqual(fields.tags)
    if (fields.missing) expect(draft.missing).toEqual(fields.missing)
    if (warnings) expect(codes(draft)).toEqual(warnings)
    if (candidates) expect(draft.warnings[0].candidates).toEqual(candidates)
    if (confidenceBelow !== undefined) expect(draft.confidence).toBeLessThan(confidenceBelow)
  })
})

describe('datas nas bordas do calendário', () => {
  it.each([
    ['2026-01-03', 'uber 18 28/12', '2025-12-28'],
    ['2026-12-20', 'uber 18 05/01', '2027-01-05'],
    ['2026-12-31', 'uber 18 amanhã', '2027-01-01'],
    ['2026-01-01', 'uber 18 ontem', '2025-12-31'],
    ['2028-03-10', 'uber 18 29/02', '2028-02-29'],
    ['2026-03-10', 'uber 18 dia 29', '2026-01-29'],
    ['2026-03-10', 'uber 18 dia 30', '2026-01-30'],
    ['2028-03-10', 'uber 18 dia 29', '2028-02-29'],
    ['2026-01-02', 'uber 18 dia 15', '2025-12-15'],
    ['2026-10-05', 'uber 18 domingo', '2026-10-04'],
    ['2026-10-05', 'uber 18 sexta feira', '2026-10-02'],
    ['2026-10-05', 'uber 18, ontem.', '2026-10-04'],
  ])('com hoje %s, "%s" é %s', (today, input, date) => {
    const draft = parse(input, { today })
    expect(draft.date).toBe(date)
    expect(draft.dateSource).toBe('TEXT')
    expect(draft.amountCents).toBe(1800)
    expect(draft.description).toBe('uber')
  })

  it('consome "dia" junto com dd/mm', () => {
    expect(parse('uber 18 dia 31/10')).toMatchObject({
      date: '2026-10-31',
      description: 'uber',
      amountCents: 1800,
    })
  })

  it.each(['29/02', '31/04', '10/13', 'dia 32', 'dia 0', '29/02/2026', '01/01/0099'])(
    '"%s" é inválida e cai em hoje',
    (expression) => {
      const draft = parse(`uber 18 ${expression}`)
      expect(codes(draft)).toEqual(['INVALID_DATE'])
      expect(draft).toMatchObject({ date: CASES_TODAY, dateSource: 'DEFAULT', amountCents: 1800 })
    },
  )

  it('não quebra quando o chamador passa um hoje inválido', () => {
    const draft = parse('uber 18 ontem', { today: 'x' })
    expect(draft.date).toBe('x')
    expect(codes(draft)).toEqual(['INVALID_DATE'])
  })
})

describe('parcelas', () => {
  it('respeita o limite informado pelo chamador', () => {
    expect(parse('tv 2400 24x c6', { maxInstallments: 24 }).installments?.count).toBe(24)
    const over = parse('tv 2400 25x c6', { maxInstallments: 24 })
    expect(over.installments).toBeNull()
    expect(over.amountCents).toBe(240000)
    expect(over.warnings).toEqual([{ code: 'INSTALLMENTS_OUT_OF_RANGE', detail: '25' }])
    expect(parse('tv 2400 48x c6').installments?.count).toBe(48)
  })

  it.each([
    'tv 10x 240 c6',
    'tv em 10x de R$ 240 c6',
    'tv 10 vezes de 240 reais c6',
    'tv 10x de 240,00 c6',
  ])('"%s" é valor por parcela', (input) => {
    expect(parse(input)).toMatchObject({
      amountCents: 240000,
      description: 'tv',
      installments: { count: 10, mode: 'PER_INSTALLMENT', perInstallmentCents: 24000 },
    })
  })

  it.each(['tv 2400 10x de 240 c6', 'tv 10x de 240 2400 c6', 'tv R$ 2.400 10x 240 c6'])(
    '"%s" consome o total que bate com as parcelas, sem aviso',
    (input) => {
      const draft = parse(input)
      expect(draft).toMatchObject({ amountCents: 240000, description: 'tv', confidence: 1 })
      expect(codes(draft)).toEqual([])
    },
  )

  it('consome o total divergente, mantém o das parcelas e avisa', () => {
    const draft = parse('tv 2000 10x de 240 c6')
    expect(draft).toMatchObject({ amountCents: 240000, description: 'tv' })
    expect(codes(draft)).toEqual(['MULTIPLE_AMOUNTS'])
  })

  it('avisa quando sobra um valor além do total', () => {
    const draft = parse('tv 50 2400 10x de 240 c6')
    expect(draft).toMatchObject({ amountCents: 240000, description: 'tv 50' })
    expect(codes(draft)).toEqual(['MULTIPLE_AMOUNTS'])
  })

  it('mantém o total quando o valor por parcela passa do limite de parcelas', () => {
    const draft = parse('tv 30x de 10 c6', { maxInstallments: 24 })
    expect(draft).toMatchObject({ amountCents: 30000, installments: null })
    expect(codes(draft)).toEqual(['INSTALLMENTS_OUT_OF_RANGE'])
  })

  it.each([
    ['tv 0x de 240 c6', null, ['INSTALLMENTS_OUT_OF_RANGE']],
    ['tv 2400 0x c6', 240000, ['INSTALLMENTS_OUT_OF_RANGE']],
    ['tv 1x de 240 c6', 24000, []],
    ['tv 10x de 12,345 c6', null, ['AMBIGUOUS_AMOUNT']],
    ['tv 40x de 9.000.000 c6', null, ['AMBIGUOUS_AMOUNT']],
  ])('"%s"', (input, amountCents, warnings) => {
    const draft = parse(input)
    expect(draft.installments).toBeNull()
    expect(draft.amountCents).toBe(amountCents)
    expect(codes(draft)).toEqual(warnings)
  })
})

describe('valores', () => {
  it.each([
    ['uber 42,90 reais nubank', 4290],
    ['uber 42reais nubank', 4200],
    ['uber + 42 nubank', 4200],
    ['uber r$ +42 nubank', 4200],
    ['uber 42, nubank', 4200],
    ['uber (42) nubank', 4200],
  ])('"%s"', (input, cents) => {
    expect(parse(input)).toMatchObject({ amountCents: cents, description: 'uber' })
  })

  it.each(['uber -50 nubank', 'uber r$-50 nubank', 'uber 0,00 nubank'])(
    '"%s" não tem valor válido',
    (input) => {
      const draft = parse(input)
      expect(draft.amountCents).toBeNull()
      expect(codes(draft)).toEqual(['ZERO_AMOUNT'])
      expect(draft.needsFallback).toBe(true)
    },
  )

  it.each(['50 r$ nubank uber', 'uber 50 R$ nubank', 'uber reais 50 nubank'])(
    '"%s" ignora a moeda solta',
    (input) => {
      const draft = parse(input)
      expect(draft).toMatchObject({ amountCents: 5000, description: 'uber' })
      for (const span of draft.spans) expect(input.slice(span.start, span.end)).toBe(span.text)
    },
  )

  it('não lê abreviações como valor', () => {
    expect(parse('notebook 2k').missing).toContain('amount')
  })

  it.each([
    ...['uber us$ 10 nubank', 'uber us$10 nubank', 'uber 10usd nubank', 'uber 10 usd nubank'],
    ...['uber 10 dolar nubank', 'uber 10 Dólares nubank', 'uber 10 dólar nubank'],
    ...['uber dolares 10 nubank', 'uber u$s 10 nubank', 'uber u$10 nubank', 'uber 10 eur nubank'],
    ...['uber 10 euro nubank', 'uber 10 euros nubank', 'uber € 10 nubank', 'uber €10 nubank'],
    ...['uber 10€ nubank', 'uber 10eur nubank'],
  ])('"%s" avisa que moeda estrangeira não é convertida', (input) => {
    const draft = parse(input)
    expect(codes(draft)).toEqual(['FOREIGN_CURRENCY_UNSUPPORTED'])
    expect(draft.amountCents).toBeNull()
    expect(draft.missing).toContain('amount')
    expect(draft.needsFallback).toBe(true)
  })

  it.each(['europa', 'eureka', 'eurofarma', 'dolarizado'])(
    '"%s" não é moeda estrangeira',
    (word) => {
      const draft = parse(`${word} 10 nubank`)
      expect(draft).toMatchObject({ amountCents: 1000, description: word })
      expect(codes(draft)).toEqual([])
    },
  )
})

describe('transferência e tipo', () => {
  it.each(['500 pj→itau', '500 pj=>itau', 'pix 500 pj itau', 'transf 500 pj itau'])(
    '"%s" move de PJ para Itaú',
    (input) => {
      expect(parse(input)).toMatchObject({
        kind: 'TRANSFER',
        account: { id: 'pj' },
        toAccount: { id: 'itau' },
        description: '',
        confidence: 0.75,
        needsFallback: false,
      })
    },
  )

  it('usa a conta padrão como origem', () => {
    const draft = parse('transf 500 pra itau', { defaultAccountId: 'nubank' })
    expect(draft.account).toEqual({ id: 'nubank', source: 'DEFAULT' })
    expect(draft.toAccount).toEqual({ id: 'itau' })
    expect(draft.confidence).toBe(0.69)
  })

  it('não usa como origem a conta padrão que é o destino', () => {
    const draft = parse('transf 500 pra itau', { defaultAccountId: 'itau' })
    expect(draft).toMatchObject({ account: null, toAccount: { id: 'itau' } })
    expect(draft.missing).toEqual(['account'])
  })

  it('marca destino ambíguo', () => {
    const accounts = [
      ...CASES_ACCOUNTS,
      { id: 'i2', name: 'Outra', aliases: ['itau'], type: 'SAVINGS' as const },
    ]
    const draft = parse('transf 500 pj → itau', { accounts })
    expect(draft.toAccount).toBeNull()
    expect(draft.warnings).toEqual([{ code: 'AMBIGUOUS_ACCOUNT', candidates: ['itau', 'i2'] }])
    expect(draft.confidence).toBe(0.38)
    expect(draft.needsFallback).toBe(true)
  })

  it.each([
    ['pix 200 pra itau', 'EXPENSE'],
    ['paguei 50 pra carteira', 'EXPENSE'],
    ['recebi 300 para nubank', 'INCOME'],
    ['estorno 30 pj → itau', 'INCOME'],
    ['presente pra vó 50 nubank', 'EXPENSE'],
  ])('"%s" não é transferência', (input, kind) => {
    expect(parse(input)).toMatchObject({ kind, toAccount: null })
  })

  it('usa o verbo de entrada quando não sobra descrição', () => {
    expect(parse('Recebi 100 nubank').description).toBe('Recebi')
  })

  it('usa a primeira conta e deixa as demais na descrição', () => {
    expect(parse('uber 18 nubank c6')).toMatchObject({
      account: { id: 'nubank' },
      description: 'uber c6',
    })
  })

  it('ignora conta padrão desconhecida', () => {
    expect(parse('uber 18', { defaultAccountId: 'apagada' }).account).toBeNull()
  })
})

describe('texto, tags e spans', () => {
  it('aponta os trechos no texto original, inclusive com acento decomposto', () => {
    const input = 'açaí  R$ 15 ontem nubank #Verão'.normalize('NFD')
    const draft = parse(input)
    for (const span of draft.spans) expect(input.slice(span.start, span.end)).toBe(span.text)
    expect(draft.spans.map((s) => [s.field, s.text.normalize('NFC')])).toEqual([
      ['description', 'açaí'],
      ['amount', 'R$ 15'],
      ['date', 'ontem'],
      ['account', 'nubank'],
      ['tag', '#Verão'],
    ])
    expect(draft.tags).toEqual(['verão'])
    expect(draft.rawText).toBe(input)
  })

  it('não repete tags', () => {
    expect(parse('uber 18 #a #A, #a#b').tags).toEqual(['a'])
  })

  it('ignora o que passa de 500 caracteres sem partir a última palavra', () => {
    const input = `${'a '.repeat(249)}12345 #fim`
    const draft = parse(input)
    expect(codes(draft)).toEqual(['TEXT_TRUNCATED'])
    expect(draft.amountCents).toBeNull()
    expect(draft.tags).toEqual([])
    expect(draft.rawText).toBe(input)
    expect(parse('b'.repeat(600)).description).toHaveLength(500)
  })
})

/** Gerador determinístico (mulberry32). */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PIECES = [
  ...['ifood', 'nubank', 'pj', 'itau', 'mercado', 'pago', 'transf', 'pix', 'pra', 'de', 'dia'],
  ...['→', '->', '=>', '#', '#tag', '+', '-', 'r$', 'us$', 'x', '10x', 'em', 'vezes', 'ontem'],
  ...['sexta', 'feira', 'estorno', 'recebi', 'gastei', '31/02', '15/09', '42,90', '1.250,00'],
  ...['12,345', '0', '99999999999999999999', 'á', 'e\u0301', '\u0301', 'İ', '😀', '\ud800', '中'],
  ...[' ', ' ', ' ', ' ', '\n', '\t', '.', ',', '/', '(', ')', '*', '[', '\\', '$'],
]

describe('propriedades', () => {
  it('nunca lança e devolve confiança e data válidas em 500 entradas aleatórias', () => {
    const next = random(20261005)
    for (let n = 0; n < 500; n++) {
      const length = n % 50 === 0 ? 5000 : Math.floor(next() * 80)
      let input = ''
      while (input.length < length) {
        input +=
          next() < 0.8
            ? PIECES[Math.floor(next() * PIECES.length)]
            : String.fromCharCode(Math.floor(next() * 0xffff))
        if (next() < 0.5) input += ' '
      }
      const draft = parse(input, { defaultAccountId: n % 2 ? 'nubank' : null })
      expect(draft.confidence).toBeGreaterThanOrEqual(0)
      expect(draft.confidence).toBeLessThanOrEqual(1)
      expect(draft.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(Number.isNaN(Date.parse(draft.date))).toBe(false)
      if (draft.amountCents !== null) {
        expect(Number.isInteger(draft.amountCents) && draft.amountCents > 0).toBe(true)
      }
      for (const span of draft.spans) expect(input.slice(span.start, span.end)).toBe(span.text)
    }
  })

  it('é determinístico', () => {
    for (const { input, ctx: extra } of QUICK_ADD_CASES) {
      expect(parse(input, extra)).toEqual(parse(input, extra))
    }
  })

  it('faz cada chamada em menos de 1 ms no melhor lote', () => {
    const inputs = QUICK_ADD_CASES.map((c) => c.input)
    const batch = () => {
      const start = performance.now()
      for (let i = 0; i < 1000; i++) parse(inputs[i % inputs.length])
      return performance.now() - start
    }
    batch() // aquecimento (JIT e cache de apelidos)
    // O orçamento que importa é o real: menos de 1 ms por chamada, ou seja, o melhor lote de
    // 1.000 chamadas abaixo de 1.000 ms. A folga sobre o tempo típico existe porque o CI roda
    // a suíte em paralelo (e com cobertura); o melhor lote mede o parser, não a carga.
    const best = Math.min(...Array.from({ length: 5 }, batch))
    expect(best / 1000).toBeLessThan(1)
  }, 30_000)
})
