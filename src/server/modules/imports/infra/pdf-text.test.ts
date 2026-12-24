/**
 * Extração de texto com PDFs sintéticos gerados em memória. O `pdf-lib` não cifra, então os casos
 * de senha simulam o `PasswordException` do PDF.js (code 1 = precisa, 2 = incorreta); a abertura
 * de um PDF cifrado de verdade só é coberta pela calibração local.
 */
import { describe, expect, it, vi } from 'vitest'
import { getDocumentProxy } from 'unpdf'
import { readFixture } from '../../../../../tests/helpers/fixtures'
import { makePdf } from '../../../../../tests/helpers/make-pdf'
import { parsePdfLines } from '../domain/file/pdf'
import { extractPdfLines } from './pdf-text'

vi.mock('unpdf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('unpdf')>()
  return { ...actual, getDocumentProxy: vi.fn(actual.getDocumentProxy) }
})

const failWith = (code: number) =>
  vi
    .mocked(getDocumentProxy)
    .mockRejectedValueOnce(Object.assign(new Error('senha'), { name: 'PasswordException', code }))

describe('extractPdfLines', () => {
  it('devolve as linhas na ordem, com colunas separadas e páginas em sequência', async () => {
    const bytes = await makePdf(['primeira\tcoluna\t10,00', 'segunda linha', 'terceira'], {
      linesPerPage: 2,
    })
    const size = bytes.byteLength
    await expect(extractPdfLines(bytes)).resolves.toEqual([
      'primeira  coluna  10,00',
      'segunda linha',
      'terceira',
    ])
    // O buffer de quem chamou não é consumido.
    expect(bytes.byteLength).toBe(size)
  })

  it('recusa PDF sem camada de texto', async () => {
    await expect(extractPdfLines(await makePdf([]))).rejects.toMatchObject({
      code: 'PDF_NO_TEXT_LAYER',
      message: expect.stringMatching(/escaneado.*OFX ou CSV/),
    })
  })

  it('recusa mais de 30 páginas', async () => {
    await expect(extractPdfLines(await makePdf(['x'], { pages: 31 }))).rejects.toMatchObject({
      code: 'PDF_TOO_LARGE',
    })
  })

  it('recusa bytes que não são um PDF', async () => {
    await expect(extractPdfLines(new TextEncoder().encode('nada'))).rejects.toMatchObject({
      code: 'PDF_UNREADABLE',
    })
  })

  it('pede a senha', async () => {
    failWith(1)
    await expect(extractPdfLines(new Uint8Array())).rejects.toMatchObject({
      code: 'PDF_PASSWORD_REQUIRED',
    })
  })

  it('avisa senha errada sem repeti-la', async () => {
    failWith(2)
    const error = await extractPdfLines(new Uint8Array(), 'segredo-de-teste').catch((e) => e)
    expect(error.code).toBe('PDF_PASSWORD_INVALID')
    expect(JSON.stringify([error.message, error.details])).not.toContain('segredo-de-teste')
    expect(vi.mocked(getDocumentProxy)).toHaveBeenLastCalledWith(expect.any(Uint8Array), {
      password: 'segredo-de-teste',
      verbosity: 0,
    })
  })

  it('faz a ida e volta de uma fatura sintética', async () => {
    const lines = readFixture('pdf/sintetico-nubank-fatura.txt').trim().split(/\r?\n/)
    const extracted = await extractPdfLines(await makePdf(lines))
    expect(parsePdfLines(extracted)).toEqual(parsePdfLines(lines))
    expect(parsePdfLines(extracted).rows).toHaveLength(5)
  })
})
