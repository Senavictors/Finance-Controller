import type { PdfReaderPort } from '../application/ports'
import { parsePdfLines } from '../domain/file/pdf'
import { extractPdfLines } from './pdf-text'

/**
 * Leitura de PDF para a importação: extrai o texto em memória e aplica o parser do layout
 * reconhecido (ou o do tipo escolhido pelo dono). A senha só vive durante esta chamada.
 */
export const pdfReader: PdfReaderPort = {
  async read(bytes, { password, kind }) {
    return parsePdfLines(await extractPdfLines(bytes, password), kind)
  },
}
