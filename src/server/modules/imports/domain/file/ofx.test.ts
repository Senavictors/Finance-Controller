import { describe, expect, it } from 'vitest'

import { readFixture } from '../../../../../../tests/helpers/fixtures'
import { parseOfx } from './ofx'

const encode = (text: string) => new TextEncoder().encode(text)
/** Só para montar bytes windows-1252: os caracteres usados coincidem com latin1. */
const latin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))
const fixture = (name: string) => parseOfx(encode(readFixture(`ofx/${name}`)))
const day = (date: Date) => date.toISOString().slice(0, 10)
const single = (body: string) => parseOfx(encode(`<OFX><BANKTRANLIST><STMTTRN>${body}`))

describe('parseOfx', () => {
  it('lê o extrato SGML de conta', () => {
    const result = fixture('sintetico-conta-corrente.ofx')
    expect(result.kind).toBe('OFX')
    expect(result.rows).toHaveLength(12)
    expect(result.rows[0]).toEqual({
      date: new Date('2026-10-01T12:00:00.000Z'),
      amountCents: -4590,
      description: 'MERCADO EXEMPLO',
      externalId: 'SINT-2026-0001',
    })
    expect(result.rows[7]?.description).toBe('CAFÉ AÇAÍ & CIA')
    expect(result.warnings.map((w) => w.code)).toEqual(['LEDGER_BALANCE'])
    expect(result.warnings[0]?.message).not.toMatch(/\d/)
    expect(JSON.stringify(result)).not.toContain('CONTA-EXEMPLO')
  })

  it('SGML e XML equivalentes dão as mesmas linhas', () => {
    const xml = fixture('sintetico-conta-xml.ofx')
    expect(xml.rows).toHaveLength(3)
    expect(xml.rows).toEqual(fixture('sintetico-conta-sgml-par.ofx').rows)
  })

  it('lê cartão, junta NAME e MEMO sem duplicar e aceita vírgula decimal', () => {
    const { rows } = fixture('sintetico-cartao.ofx')
    expect(rows.map((r) => [day(r.date), r.amountCents, r.description, r.externalId])).toEqual([
      ['2026-10-06', -5990, 'LOJA MODELO PARCELA EXEMPLO', 'SINT-CART-0001'],
      ['2026-10-07', -1200, 'PADARIA TESTE', undefined],
      ['2026-10-08', 1000, 'ESTORNO EXEMPLO', 'SINT-CART-0003'],
    ])
  })

  it('usa só a data de DTPOSTED e ignora TRNTYPE no sinal', () => {
    const [row] = single(
      '<TRNTYPE>CREDIT<DTPOSTED>20260912235959.000[-3:BRT]<TRNAMT>-1.5000<MEMO>X</STMTTRN>',
    ).rows
    expect(day(row!.date)).toBe('2026-09-12')
    expect(row!.amountCents).toBe(-150)
  })

  it('decodifica windows-1252, entidades numéricas e CDATA', () => {
    const header = 'OFXHEADER:100\r\nENCODING:USASCII\r\nCHARSET:1252\r\n\r\n'
    const body = '<OFX><STMTTRN><DTPOSTED>20260912<TRNAMT>-10<MEMO>AÇÃO</STMTTRN></OFX>'
    expect(parseOfx(latin1(header + body)).rows[0]?.description).toBe('AÇÃO')
    const extra = single(
      '<DTPOSTED>20260912<TRNAMT>.5<NAME><![CDATA[LOJA <1>]]></NAME><MEMO>A &#38; B &#x26; &zz;</MEMO>',
    )
    expect(extra.rows[0]?.description).toBe('LOJA <1> A & B & &zz;')
    expect(extra.rows[0]?.amountCents).toBe(50)
  })

  it('sem descrição usa texto padrão', () => {
    expect(single('<DTPOSTED>20260912<TRNAMT>+2.00').rows[0]?.description).toBe('Sem descrição')
  })

  it('linha inválida vira ROW_ERROR e as demais seguem', () => {
    const result = parseOfx(
      encode(
        '<OFX><STMTTRN><DTPOSTED>20260231<TRNAMT>-1.00<MEMO>SEGREDO' +
          '<STMTTRN><DTPOSTED>20260912<TRNAMT>abc<STMTTRN><DTPOSTED>20260912<TRNAMT>-1.005' +
          '<STMTTRN><DTPOSTED>20260912<TRNAMT>-1.00<MEMO>OK</STMTTRN>',
      ),
    )
    expect(result.rows).toHaveLength(1)
    expect(result.unparsedLines).toBe(3)
    expect(result.warnings.map((w) => [w.code, w.line])).toEqual([
      ['ROW_ERROR', 1],
      ['ROW_ERROR', 2],
      ['ROW_ERROR', 3],
    ])
    expect(JSON.stringify(result.warnings)).not.toContain('SEGREDO')
  })

  it('avisa quando não há lançamentos e recusa o que não é OFX', () => {
    expect(parseOfx(encode('<OFX></OFX>')).warnings[0]?.code).toBe('NO_ROWS')
    expect(() => parseOfx(encode('a;b'))).toThrow(
      expect.objectContaining({ code: 'FORMAT_NOT_RECOGNIZED' }),
    )
    expect(() => parseOfx(new Uint8Array())).toThrow(
      expect.objectContaining({ code: 'FILE_EMPTY' }),
    )
  })
})
