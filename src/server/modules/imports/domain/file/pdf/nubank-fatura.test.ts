import { describe, expect, it } from 'vitest'
import { readFixture } from '../../../../../../../tests/helpers/fixtures'
import { nubankFaturaParser } from './nubank-fatura'

const lines = readFixture('pdf/sintetico-nubank-fatura.txt').split(/\r?\n/)
const parse = (input: readonly string[]) => nubankFaturaParser.parse(input)
const day = (date?: Date) => date?.toISOString().slice(0, 10)

describe('fatura Nubank', () => {
  const result = parse(lines)

  it('lê período, vencimento, total e limites', () => {
    expect(result.statement).toMatchObject({
      totalCents: 14890,
      creditLimitCents: 200000,
      availableLimitCents: 100000,
    })
    expect(day(result.statement?.dueDate)).toBe('2026-10-15')
    expect(day(result.statement?.periodStart)).toBe('2026-09-08')
    expect(day(result.statement?.periodEnd)).toBe('2026-10-07')
  })

  it('lê as transações sem o final do cartão', () => {
    expect(result.warnings).toEqual([])
    expect(result.rows.map((r) => [r.description, r.amountCents])).toEqual([
      ['Mercado Exemplo', -4290],
      ['Loja Exemplo - Parcela 1/2', -10000],
      ['Pagamento em 15 SET', 30000],
      ['IOF de Pix no Crédito', -100],
      ['Juros de Pix no Crédito', -500],
    ])
    expect(result.rows.map((r) => r.hints)).toEqual([
      { kind: 'EXPENSE', merchantRaw: 'Mercado Exemplo' },
      { kind: 'EXPENSE', merchantRaw: 'Loja Exemplo', installment: { current: 1, total: 2 } },
      { kind: 'CARD_PAYMENT' },
      { kind: 'FEE', marker: 'PIX_CREDIT' },
      { kind: 'INTEREST', marker: 'PIX_CREDIT' },
    ])
  })

  it('acusa TOTAL_MISMATCH sem citar valores', () => {
    const changed = lines.map((l) => l.replace('R$ 42,90', 'R$ 41,90'))
    const warnings = parse(changed).warnings
    expect(warnings.map((w) => w.code)).toEqual(['TOTAL_MISMATCH'])
    expect(warnings[0].message).not.toMatch(/\d/)
  })

  it('trata virada de ano, parcela 3/10, pagamento anterior ao período e estorno', () => {
    const result = parse([
      'Período vigente: 08 DEZ a 07 JAN',
      'Data de vencimento: 15 JAN 2027',
      'Total a pagar R$ 1,00',
      'TRANSAÇÕES',
      'DE 08 DEZ A 07 JAN',
      '01 DEZ Pagamento em 01 DEZ −R$ 3,00',
      '20 DEZ •••• 0000 Loja Exemplo - Parcela 3/10 R$ 10,00',
      '02 JAN Estorno de Loja Exemplo -R$ 1,00',
      '02 JAN IOF de compra internacional R$ 1,00',
      '02 JAN Loja Exemplo - Parcela 11/10 R$ 1,00',
      '31 FEV Loja Exemplo R$ 1,00',
      'texto solto',
      'página 2',
    ])
    expect(result.rows.map((r) => day(r.date))).toEqual([
      '2026-12-01',
      '2026-12-20',
      '2027-01-02',
      '2027-01-02',
      '2027-01-02',
    ])
    expect(day(result.statement?.periodStart)).toBe('2026-12-08')
    expect(result.rows[0].amountCents).toBe(300)
    expect(result.rows[1].hints?.installment).toEqual({ current: 3, total: 10 })
    expect(result.rows[2]).toMatchObject({ amountCents: 100, hints: { kind: 'REFUND' } })
    expect(result.rows[3].hints).toEqual({ kind: 'FEE', marker: 'INTERNATIONAL' })
    expect(result.rows[4].hints?.installment).toBeUndefined()
    expect(result.unparsedLines).toBe(1)
    expect(result.warnings.map((w) => w.code)).toContain('ROW_ERROR')
  })

  it('funciona sem período e sem total', () => {
    const result = parse(['Data de vencimento: 15 OUT 2026', 'TRANSAÇÕES'])
    expect(result.statement?.periodEnd).toBeUndefined()
    expect(result.warnings.map((w) => w.code)).toEqual(['TOTAL_MISMATCH', 'NO_ROWS'])
  })

  it('recusa fatura sem vencimento', () => {
    expect(() => parse(['Total a pagar R$ 1,00'])).toThrow(
      expect.objectContaining({ code: 'PDF_LAYOUT_UNRECOGNIZED' }),
    )
  })
})
