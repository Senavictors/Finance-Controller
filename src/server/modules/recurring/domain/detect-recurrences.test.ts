import { describe, expect, it } from 'vitest'

import { monthly, TODAY, txn } from '../application/insight-test-helpers'
import { detectRecurrences } from './detect-recurrences'
import type { RecurrenceTxn } from './recurrence-data'

const detect = (txns: RecurrenceTxn[], today = TODAY) => detectRecurrences(txns, { today })
const at = (dates: string[], cents = 3000, description?: string) =>
  dates.map((date) => txn(date, cents, description))

describe('critério mensal', () => {
  it('3 em 4 meses com um mês faltando é sugerido', () => {
    const [found, ...rest] = detect(at(['2026-09-10', '2026-10-12', '2026-12-09']))
    expect(rest).toEqual([])
    expect(found).toMatchObject({
      periodicidade: 'mensal',
      valorTipicoCents: 3000,
      diaTipico: 10,
      contaId: 'conta',
    })
    expect(found!.ocorrencias.map((o) => o.data)).toEqual([
      '2026-09-10',
      '2026-10-12',
      '2026-12-09',
    ])
  })

  it('o mês corrente ainda sem cobrança não esconde a conta que falhou uma vez', () => {
    const rows = [...at(['2026-08-10', '2026-09-10', '2026-11-10']), txn('2026-12-02', 900, 'X9')]
    expect(detect(rows)).toHaveLength(1)
  })

  it('2 ocorrências não bastam', () => {
    expect(detect(at(['2026-10-10', '2026-11-10']))).toEqual([])
  })

  it('valor 15% acima entra; 16% não', () => {
    const rows = (third: number) => [
      ...at(['2026-09-10', '2026-10-10'], 10_000),
      txn('2026-11-10', third),
    ]
    expect(detect(rows(11_500))).toHaveLength(1)
    expect(detect(rows(11_600))).toEqual([])
  })

  it('dia 31, 1 e 30 contam como o mesmo dia', () => {
    const [found] = detect(at(['2026-08-31', '2026-10-01', '2026-10-30']))
    expect(found).toMatchObject({ diaTipico: 31, periodicidade: 'mensal' })
    expect(found!.ocorrencias).toHaveLength(3)
  })

  it('atravessa o ano e fevereiro', () => {
    const rows = at(['2025-12-31', '2026-01-31', '2026-02-28'])
    expect(detect(rows, '2026-03-05')[0]).toMatchObject({ diaTipico: 31 })
  })

  it('dia a mais de 3 não casa', () => {
    expect(detect(at(['2026-09-05', '2026-10-10', '2026-11-15']))).toEqual([])
  })

  it('padrão antigo que parou há meses não é sugerido', () => {
    const rows = [...at(['2026-03-10', '2026-04-10', '2026-05-10']), txn('2026-12-10', 77, 'Zz')]
    expect(detect(rows)).toEqual([])
  })
})

describe('agrupamento', () => {
  it('mesmo estabelecimento com duas faixas de valor dá duas sugestões', () => {
    const found = detect([...monthly(3000), ...monthly(9000)])
    expect(found.map((s) => s.valorTipicoCents)).toEqual([9000, 3000])
    expect(new Set(found.map((s) => s.chave)).size).toBe(2)
  })

  it('"nome" e "Pagamento de boleto efetuado - nome" são o mesmo favorecido', () => {
    const rows = [
      txn('2026-09-10', 3000, 'SINTETICO Condominio'),
      txn('2026-10-10', 3000, 'Pagamento de boleto efetuado - SINTETICO Condominio'),
      txn('2026-11-10', 3000, 'Pagamento de boleto efetuado - SINTETICO Condominio - 000'),
    ]
    expect(detect(rows)).toHaveLength(1)
  })

  it('contas diferentes não se misturam', () => {
    const rows = [
      ...at(['2026-09-10', '2026-10-10']),
      txn('2026-11-10', 3000, 'SINTETICO Stream', { accountId: 'cartao' }),
    ]
    expect(detect(rows)).toEqual([])
  })

  it('a chave não muda com ocorrência nova', () => {
    const rows = monthly()
    const before = detect(rows)[0]!.chave
    const after = detect([...rows, txn('2026-12-10', 3150)])[0]!
    expect(after.chave).toBe(before)
    expect(after.chave).toMatch(/^[0-9a-f]{32}$/)
  })

  it('usa a categoria mais frequente', () => {
    const rows = monthly().map((row, i) => ({ ...row, categoryId: i === 0 ? 'b' : 'a' }))
    expect(detect(rows)[0]!.categoriaId).toBe('a')
  })
})

describe('ruído', () => {
  it.each([
    'SINTETICO IOF compra',
    'SINTETICO juros',
    'SINTETICO multa',
    'SINTETICO tarifa',
    'Estorno - SINTETICO Stream',
    'SINTETICO ajuste',
    'Pagamento de fatura',
    'SINTETICO entre contas',
  ])('ignora "%s"', (description) => {
    expect(detect(monthly(3000, description))).toEqual([])
  })

  it.each(['FEE', 'INTEREST', 'TRANSFER', 'CARD_PAYMENT', 'ADJUSTMENT', 'INCOME'])(
    'ignora o tipo %s',
    (kind) => {
      expect(detect(monthly(3000, 'SINTETICO Stream', { kind }))).toEqual([])
    },
  )

  it('ignora previsto, entrada, aporte em meta e gasto devolvido por inteiro', () => {
    expect(detect(monthly(3000, 'SINTETICO A', { status: 'PLANNED' }))).toEqual([])
    expect(detect(monthly(-3000))).toEqual([])
    expect(detect(monthly(3000, 'SINTETICO A', { goalContribution: true }))).toEqual([])
    expect(detect(monthly(3000, 'SINTETICO A', { refundedCents: 3000 }))).toEqual([])
  })

  it('descarta grupo com várias cobranças por mês', () => {
    const rows = ['09', '10', '11'].flatMap((month) =>
      ['03', '10', '17', '24'].map((day) => txn(`2026-${month}-${day}`, 3000, 'SINTETICO Corrida')),
    )
    expect(detect(rows)).toEqual([])
  })

  it('uma cobrança extra num mês não derruba a assinatura', () => {
    expect(detect([...monthly(), txn('2026-10-20', 3000)])).toHaveLength(1)
  })
})

describe('favorecido frequente', () => {
  const months = ['09', '10', '11']
  const fixed = (day: string, cents: number) =>
    months.map((month) => txn(`2026-${month}-${day}`, cents, 'SINTETICO Loja'))
  const loose = [
    txn('2026-09-14', 31_000, 'SINTETICO Loja'),
    txn('2026-10-25', 47_000, 'SINTETICO Loja'),
    txn('2026-11-02', 63_000, 'SINTETICO Loja'),
  ]

  it('três assinaturas de preço fixo e compras avulsas dão três sugestões', () => {
    const rows = [...fixed('05', 2000), ...fixed('12', 4000), ...fixed('20', 9000), ...loose]
    expect(detect(rows).map((s) => s.valorTipicoCents)).toEqual([9000, 4000, 2000])
  })

  it('duas linhas de operadora dão duas sugestões', () => {
    expect(detect([...fixed('05', 5000), ...fixed('20', 8000)])).toHaveLength(2)
  })

  it('mercado com valores variados não vira sugestão', () => {
    const rows = months.flatMap((month, m) =>
      ['03', '10', '17', '24'].map((day, d) =>
        txn(`2026-${month}-${day}`, 8000 + d * 4000 + m * 500, 'SINTETICO Mercado'),
      ),
    )
    expect(detect(rows)).toEqual([])
  })

  it('preço que varia mais de 1% não é sugerido; até 1% é', () => {
    const others = [...fixed('05', 2000), ...fixed('12', 4000)]
    const third = (cents: number) => [
      txn('2026-09-20', 10_000, 'SINTETICO Loja'),
      txn('2026-10-20', 10_000, 'SINTETICO Loja'),
      txn('2026-11-20', cents, 'SINTETICO Loja'),
    ]
    expect(detect([...others, ...third(10_100)])).toHaveLength(3)
    expect(detect([...others, ...third(10_101)])).toHaveLength(2)
  })

  it.each([
    [4, 4],
    [5, 0],
    [6, 0],
  ])('%i faixas fixas no mesmo favorecido dão %i sugestões', (bands, expected) => {
    const rows = Array.from({ length: bands }, (_, i) =>
      fixed(String(3 + i * 4).padStart(2, '0'), 1000 * 2 ** i),
    ).flat()
    expect(detect(rows)).toHaveLength(expected)
  })
})

describe('anual', () => {
  const pad = txn('2026-12-18', 55, 'Zz')

  it('duas cobranças em anos seguidos no mesmo mês', () => {
    const [found] = detect([...at(['2025-11-30', '2026-12-02'], 40_000, 'SINTETICO Seguro'), pad])
    expect(found).toMatchObject({ periodicidade: 'anual', mesAnual: 12, valorTipicoCents: 40_000 })
  })

  it('uma só, mês diferente ou vencida há mais de um ano não é sugerida', () => {
    expect(detect([...at(['2026-11-30'], 40_000), pad])).toEqual([])
    expect(detect([...at(['2025-10-10', '2026-11-30'], 40_000), pad])).toEqual([])
    expect(detect([...at(['2023-11-30', '2024-11-30'], 40_000), pad])).toEqual([])
  })
})
