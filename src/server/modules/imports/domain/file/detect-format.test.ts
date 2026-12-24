import { describe, expect, it } from 'vitest'

import { readFixture } from '../../../../../../tests/helpers/fixtures'
import { detectFormat } from './detect-format'

const encode = (text: string) => new TextEncoder().encode(text)

describe('detectFormat', () => {
  it.each([
    ['ofx/sintetico-conta-corrente.ofx', 'OFX'],
    ['ofx/sintetico-conta-xml.ofx', 'OFX'],
    ['csv/sintetico-extrato.csv', 'CSV'],
    ['csv/sintetico-virgula-en.csv', 'CSV'],
  ])('%s é %s', (path, format) => {
    expect(detectFormat(encode(readFixture(path)))).toBe(format)
  })

  it('reconhece PDF pelos primeiros bytes e OFX com BOM', () => {
    expect(detectFormat(encode('%PDF-1.7\n'))).toBe('PDF')
    expect(detectFormat(encode('\ufeffOFXHEADER:100\n'))).toBe('OFX')
  })

  it('devolve null para binário, vazio e texto sem delimitador', () => {
    const binary = Uint8Array.from({ length: 512 }, (_, i) => (i * 37 + 11) % 256)
    expect(detectFormat(binary)).toBeNull()
    expect(detectFormat(new Uint8Array())).toBeNull()
    expect(detectFormat(encode('um texto qualquer'))).toBeNull()
  })
})
