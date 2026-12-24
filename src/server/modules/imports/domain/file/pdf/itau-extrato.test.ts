import { describe, expect, it } from 'vitest'
import { readFixture } from '../../../../../../../tests/helpers/fixtures'
import { itauExtratoParser } from './itau-extrato'

const lines = readFixture('pdf/sintetico-itau-extrato.txt').split(/\r?\n/)
const parse = (input: readonly string[]) => itauExtratoParser.parse(input)
const codes = (input: readonly string[]) => parse(input).warnings.map((w) => w.code)
const HEADER = 'data lançamentos ag./origem valor (R$) saldo (R$)'

describe('extrato Itaú', () => {
  const result = parse(lines)
  const row = (start: string) => result.rows.find((r) => r.description.startsWith(start))

  it('lê o fixture íntegro sem avisos e sem linhas de saldo', () => {
    expect(result.warnings).toEqual([])
    expect(result.unparsedLines).toBe(0)
    expect(result.rows).toHaveLength(9)
    expect(result.rows.some((r) => r.description.startsWith('SALDO'))).toBe(false)
  })

  it('classifica cada tipo de lançamento', () => {
    expect(row('PIX TRANSF')).toMatchObject({
      description: 'PIX TRANSF PESSOA TESTE',
      amountCents: -15000,
      hints: { kind: 'EXPENSE', counterpartyType: 'PERSON' },
    })
    expect(row('PIX QRS')).toMatchObject({
      description: 'PIX QRS MERCADO EXEMPLO',
      hints: { kind: 'EXPENSE', counterpartyType: 'COMPANY', merchantRaw: 'MERCADO EXEMPLO' },
    })
    expect(row('DA ')?.hints).toEqual({ kind: 'EXPENSE', merchantRaw: 'EMPRESA EXEMPLO' })
    expect(row('JUROS')?.hints).toEqual({ kind: 'INTEREST', categoryHint: 'Juros e encargos' })
    expect(row('IOF')?.hints).toEqual({ kind: 'FEE', categoryHint: 'Impostos e taxas' })
    expect(row('SEGURO')?.hints?.kind).toBe('FEE')
    expect(row('PAY ')?.hints).toEqual({ kind: 'EXPENSE', merchantRaw: 'PADARIA TESTE' })
    expect(row('FATURA PAGA')?.hints?.kind).toBe('CARD_PAYMENT')
    expect(row('SISPAG')).toMatchObject({
      amountCents: 200000,
      balanceCents: 270020,
      hints: { kind: 'INCOME', merchantRaw: 'EMPRESA EXEMPLO' },
    })
    expect(row('PAY ')?.balanceCents).toBeUndefined()
    expect(row('SISPAG')?.date.toISOString()).toBe('2026-09-05T12:00:00.000Z')
  })

  it('acusa saldo que não fecha citando a data, sem valores', () => {
    const changed = lines.map((l) => l.replace('-89,90', '-88,90'))
    const warnings = parse(changed).warnings
    expect(warnings).toHaveLength(1)
    expect(warnings[0].code).toBe('BALANCE_MISMATCH')
    expect(warnings[0].message).toContain('03/09/2026')
    expect(warnings[0].message).not.toMatch(/,\d{2}/)
    expect(parse(changed).rows).toHaveLength(9)
  })

  it('trata negativos com milhar, estorno, tabulação e saldo no meio da palavra', () => {
    const rows = parse([
      HEADER,
      '10/09/2026   PIX TRANSF\tPESSOA TESTE -1.234,56',
      '10/09/2026 ESTORNO LOJA EXEMPLO 10,00',
      '10/09/2026 LOJA SALDO DO DIA -5,00',
      '10/09/2026 PIX QRS MERCADO EXEMPLO10/09 7,00',
      '10/09/2026 LOJA EXEMPLO -0,00',
    ]).rows
    expect(rows).toHaveLength(5)
    expect(rows[0].amountCents).toBe(-123456)
    expect(rows[1].hints?.kind).toBe('REFUND')
    expect(rows[2].description).toBe('LOJA SALDO DO DIA')
    expect(rows[3].hints?.kind).toBe('INCOME')
    expect(Object.is(rows[4].amountCents, -0)).toBe(false)
  })

  it('aceita dia sem lançamentos', () => {
    expect(
      codes([
        HEADER,
        '01/09/2026 SALDO ANTERIOR 10,00',
        '02/09/2026 SALDO DO DIA 10,00',
        '02/09/2026 SALDO FINAL 10,00',
        'página 1',
      ]),
    ).toEqual(['NO_ROWS'])
  })

  it('não descarta linha estranha nem data inválida em silêncio', () => {
    const result = parse([
      HEADER,
      '31/02/2026 LOJA EXEMPLO -1,00',
      'texto solto',
      '01/09/2026 LOJA EXEMPLO -1,00',
    ])
    expect(result.rows).toHaveLength(1)
    expect(result.warnings.map((w) => [w.code, w.line])).toEqual([
      ['ROW_ERROR', 2],
      ['UNPARSED_LINE', 3],
      ['LOW_PARSE_CONFIDENCE', undefined],
    ])
    expect(result.unparsedLines).toBe(1)
  })

  it('trunca descrições longas', () => {
    const long = 'LOJA '.repeat(60)
    expect(parse([HEADER, `01/09/2026 ${long}-1,00`]).rows[0].description).toHaveLength(200)
  })

  it('devolve NO_ROWS para documento vazio', () => {
    expect(parse([])).toMatchObject({ rows: [], warnings: [{ code: 'NO_ROWS' }] })
  })
})
