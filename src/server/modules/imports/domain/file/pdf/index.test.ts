import { describe, expect, it } from 'vitest'
import { readFixture } from '../../../../../../../tests/helpers/fixtures'
import type { PdfImportKind } from '../types'
import { PDF_PARSERS, parsePdfLines } from './index'

const FIXTURES: ReadonlyArray<[string, PdfImportKind]> = [
  ['itau-extrato', 'PDF_ITAU_EXTRATO'],
  ['itau-fatura', 'PDF_ITAU_FATURA'],
  ['nubank-extrato', 'PDF_NUBANK_EXTRATO'],
  ['nubank-fatura', 'PDF_NUBANK_FATURA'],
]
const read = (name: string) => readFixture(`pdf/sintetico-${name}.txt`).split(/\r?\n/)

describe('parsePdfLines', () => {
  it('registra os quatro parsers', () => {
    expect(PDF_PARSERS.map((p) => p.kind)).toEqual(FIXTURES.map(([, kind]) => kind))
  })

  it.each(FIXTURES)('detecta %s', (name, kind) => {
    const lines = read(name)
    expect(parsePdfLines(lines).kind).toBe(kind)
    const scores = PDF_PARSERS.filter((p) => p.kind !== kind).map((p) => p.detect(lines))
    expect(Math.max(...scores)).toBeLessThan(0.6)
  })

  it.each(FIXTURES)('não deixa dado sensível nas descrições de %s', (name) => {
    for (const { description, hints } of parsePdfLines(read(name)).rows) {
      const text = `${description} ${hints?.merchantRaw ?? ''}`
      expect(text).not.toMatch(/[•*]{2,}|ag[eê]ncia|conta:|\d{5}-\d|\d{3}\.\d{3}/i)
    }
  })

  it('recusa um PDF qualquer sugerindo OFX ou CSV', () => {
    const attempt = () => parsePdfLines(['lista de compras', 'arroz', 'feijão'])
    expect(attempt).toThrow(
      expect.objectContaining({
        name: 'FileImportError',
        code: 'PDF_LAYOUT_UNRECOGNIZED',
        message: expect.stringMatching(/OFX.*CSV/),
      }),
    )
  })

  it('recusa empate entre layouts', () => {
    const mixed = [...read('itau-extrato'), ...read('nubank-extrato')]
    expect(() => parsePdfLines(mixed)).toThrow(
      expect.objectContaining({ code: 'PDF_LAYOUT_UNRECOGNIZED' }),
    )
  })

  it('pula a detecção com forcedKind', () => {
    expect(parsePdfLines(['lista de compras'], 'PDF_NUBANK_EXTRATO')).toMatchObject({
      kind: 'PDF_NUBANK_EXTRATO',
      rows: [],
    })
    expect(() => parsePdfLines([], 'PDF_OUTRO' as PdfImportKind)).toThrow()
  })
})
