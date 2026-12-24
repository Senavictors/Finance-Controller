/**
 * PDF sintético em memória para os testes da importação (FC2-F4-02). Cada string vira uma linha;
 * `\t` separa colunas. Só caracteres que a Helvetica padrão codifica (WinAnsi).
 */
import { PDFDocument, StandardFonts } from 'pdf-lib'

const WIDTH = 1000
const HEIGHT = 842
const MARGIN = 40
const SIZE = 9
const LINE_HEIGHT = 14
const COLUMN_WIDTH = 220

export interface MakePdfOptions {
  /** Linhas por página (padrão: o que cabe). */
  linesPerPage?: number
  /** Páginas no mínimo; as que sobram ficam em branco. */
  pages?: number
}

export async function makePdf(
  lines: readonly string[],
  { linesPerPage = 54, pages = 1 }: MakePdfOptions = {},
): Promise<Uint8Array> {
  const document = await PDFDocument.create()
  const font = await document.embedFont(StandardFonts.Helvetica)
  const total = Math.max(pages, Math.ceil(lines.length / linesPerPage))

  for (let number = 0; number < total; number++) {
    const page = document.addPage([WIDTH, HEIGHT])
    const chunk = lines.slice(number * linesPerPage, (number + 1) * linesPerPage)
    chunk.forEach((line, index) => {
      line.split('\t').forEach((text, column) => {
        if (text === '') return
        page.drawText(text, {
          x: MARGIN + column * COLUMN_WIDTH,
          y: HEIGHT - MARGIN - index * LINE_HEIGHT,
          size: SIZE,
          font,
        })
      })
    })
  }
  return document.save()
}
