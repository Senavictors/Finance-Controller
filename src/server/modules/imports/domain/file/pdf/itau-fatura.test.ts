import { describe, expect, it } from 'vitest'
import { readFixture } from '../../../../../../../tests/helpers/fixtures'
import { itauFaturaParser } from './itau-fatura'

const lines = readFixture('pdf/sintetico-itau-fatura.txt').split(/\r?\n/)
const parse = (input: readonly string[]) => itauFaturaParser.parse(input)
const day = (date?: Date) => date?.toISOString().slice(0, 10)
const HEAD = ['Vencimento 15/01/2026', 'Fechamento 08/01/2026', 'Total desta fatura R$ 10,00']
const PURCHASES = 'Lançamentos: compras e saques'

describe('fatura Itaú', () => {
  const result = parse(lines)
  const row = (start: string) => result.rows.find((r) => r.description.startsWith(start))

  it('lê o resumo', () => {
    expect(result.statement).toMatchObject({
      totalCents: 24465,
      minPaymentCents: 3670,
      creditLimitCents: 300000,
      availableLimitCents: 200000,
    })
    expect(day(result.statement?.dueDate)).toBe('2026-10-15')
    expect(day(result.statement?.closingDate)).toBe('2026-10-08')
  })

  it('fecha o total e ignora as próximas faturas', () => {
    expect(result.warnings.map((w) => w.code)).toEqual(['FUTURE_SECTION_IGNORED'])
    expect(result.unparsedLines).toBe(0)
    expect(result.rows).toHaveLength(7)
  })

  it('lê pagamentos, compras, internacionais, produtos e encargos', () => {
    expect(row('PAGAMENTO')).toMatchObject({ amountCents: 50000, hints: { kind: 'CARD_PAYMENT' } })
    expect(row('MERCADO')).toMatchObject({
      description: 'MERCADO EXEMPLO 03/10',
      amountCents: -12000,
      hints: {
        kind: 'EXPENSE',
        merchantRaw: 'MERCADO EXEMPLO',
        installment: { current: 3, total: 10 },
        categoryHint: 'ALIMENTACAO',
        city: 'SAO PAULO',
      },
    })
    expect(row('LOJA')?.hints).toMatchObject({ categoryHint: 'VESTUARIO', city: 'CAMPINAS' })
    expect(row('SERVICO')).toMatchObject({
      amountCents: -5000,
      hints: { marker: 'INTERNATIONAL' },
    })
    expect(row('IOF')).toMatchObject({
      amountCents: -175,
      hints: { kind: 'FEE', marker: 'INTERNATIONAL' },
    })
    expect(day(row('IOF')?.date)).toBe('2026-09-18')
    expect(row('SEGURO')?.hints).toMatchObject({
      kind: 'FEE',
      installment: { current: 2, total: 12 },
    })
    expect(row('JUROS')).toMatchObject({ amountCents: -300, hints: { kind: 'INTEREST' } })
    expect(day(row('JUROS')?.date)).toBe('2026-10-08')
  })

  it('acusa TOTAL_MISMATCH quando uma linha some', () => {
    const changed = lines.filter((l) => !l.startsWith('15/09'))
    const warning = parse(changed).warnings.find((w) => w.code === 'TOTAL_MISMATCH')
    expect(warning?.message).not.toMatch(/\d/)
  })

  it('trata virada de ano, compra sem categoria, cotação 5,25, 12/12 e estorno', () => {
    const rows = parse([
      ...HEAD,
      PURCHASES,
      '28/12 LOJA EXEMPLO 12/12 10,00',
      '02/01 LOJA EXEMPLO -5,00',
      'Lançamentos internacionais',
      '03/01 SERVICO EXEMPLO EUR 2,00 cotação 5,25 10,50',
    ]).rows
    expect(rows.map((r) => day(r.date))).toEqual(['2025-12-28', '2026-01-02', '2026-01-03'])
    expect(rows[0].hints).toMatchObject({ installment: { current: 12, total: 12 } })
    expect(rows[0].hints?.categoryHint).toBeUndefined()
    expect(rows[1]).toMatchObject({ amountCents: 500, hints: { kind: 'REFUND' } })
    expect(rows[2].amountCents).toBe(-1050)
  })

  it('classifica encargos, anuidade, parcela impossível e linhas estranhas', () => {
    const result = parse([
      ...HEAD,
      PURCHASES,
      'data estabelecimento valor',
      '31/02 LOJA EXEMPLO 1,00',
      '02/01 LOJA EXEMPLO 13/12 1,00',
      'linha estranha',
      'Lançamentos internacionais',
      '31/02 SERVICO EXEMPLO USD 1,00 cotação 5,00 5,00',
      'Lançamentos: produtos e serviços',
      '02/01 ANUIDADE EXEMPLO 1,00',
      '02/01 PARCELAMENTO DE FATURA 1,00',
      '02/01 JUROS ROTATIVO 1,00',
      'Encargos financeiros',
      '02/01 IOF DE ATRASO 1,00',
      'MULTA 2,00',
      'Total dos encargos 3,00',
    ])
    expect(result.rows.map((r) => r.hints?.kind)).toEqual([
      'EXPENSE',
      'FEE',
      'EXPENSE',
      'INTEREST',
      'FEE',
      'FEE',
    ])
    expect(result.rows[0].hints?.installment).toBeUndefined()
    expect(result.unparsedLines).toBe(1)
    expect(result.warnings.filter((w) => w.code === 'ROW_ERROR')).toHaveLength(2)
  })

  it('avisa quando o total não está no documento', () => {
    const changed = lines.filter((l) => !l.startsWith('Total desta'))
    expect(parse(changed).warnings.map((w) => w.code)).toContain('TOTAL_MISMATCH')
  })

  it.each([
    ['Vencimento', 'o vencimento'],
    ['Fechamento', 'a data de fechamento'],
  ])('recusa fatura sem %s', (label, message) => {
    const changed = lines.filter((l) => !l.startsWith(label))
    expect(() => parse(changed)).toThrow(
      expect.objectContaining({
        code: 'PDF_LAYOUT_UNRECOGNIZED',
        message: expect.stringContaining(message),
      }),
    )
  })
})
