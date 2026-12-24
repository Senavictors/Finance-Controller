/**
 * Extração das linhas de texto de um PDF (FC2-F4-02). Tudo em memória: nada vai para disco nem
 * para log, e a senha só existe durante a chamada.
 */
import { getDocumentProxy } from 'unpdf'
import { FileImportError, MAX_PDF_PAGES } from '../domain/file/types'

/** Itens com diferença de altura até este valor são a mesma linha. */
const SAME_LINE_TOLERANCE = 2
/** Vão horizontal acima deste valor separa colunas (dois espaços). */
const COLUMN_GAP = 12
/** Pedaços encostados são a mesma palavra. */
const TOUCHING_GAP = 1

interface Item {
  text: string
  x: number
  y: number
  width: number
}

function joinLine(items: Item[]): string {
  return items
    .sort((a, b) => a.x - b.x)
    .reduce((line, item, index) => {
      if (index === 0) return item.text
      const previous = items[index - 1]
      const gap = item.x - (previous.x + previous.width)
      const separator = gap > COLUMN_GAP ? '  ' : gap < TOUCHING_GAP ? '' : ' '
      return line + separator + item.text
    }, '')
    .replace(/ {3,}/g, '  ')
    .trim()
}

function toLines(items: Item[]): string[] {
  const lines: Item[][] = []
  let lineY = 0
  for (const item of [...items].sort((a, b) => b.y - a.y)) {
    const current = lines.at(-1)
    if (current && Math.abs(lineY - item.y) <= SAME_LINE_TOLERANCE) {
      current.push(item)
    } else {
      lines.push([item])
      lineY = item.y
    }
  }
  return lines.map(joinLine).filter((line) => line !== '')
}

function toFileError(error: unknown, hasPassword: boolean): FileImportError {
  if (error instanceof FileImportError) return error
  if (error instanceof Error && error.name === 'PasswordException') {
    const incorrect = (error as Error & { code?: number }).code === 2 || hasPassword
    return incorrect
      ? new FileImportError('PDF_PASSWORD_INVALID', 'A senha do PDF está incorreta.')
      : new FileImportError(
          'PDF_PASSWORD_REQUIRED',
          'Este PDF é protegido por senha. Informe a senha para importar.',
        )
  }
  return new FileImportError(
    'PDF_UNREADABLE',
    'Não foi possível ler este PDF. Baixe o arquivo de novo no banco ou importe OFX ou CSV.',
  )
}

/** Linhas de todas as páginas, em ordem de leitura. Falha sempre como `FileImportError`. */
export async function extractPdfLines(bytes: Uint8Array, password?: string): Promise<string[]> {
  try {
    // O PDF.js transfere o buffer que recebe: vai uma cópia. `verbosity: 0` cala os avisos dele.
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { password, verbosity: 0 })
    try {
      if (pdf.numPages > MAX_PDF_PAGES) {
        throw new FileImportError(
          'PDF_TOO_LARGE',
          `O PDF tem mais de ${MAX_PDF_PAGES} páginas. Exporte um período menor.`,
        )
      }
      const lines: string[] = []
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number)
        const content = await page.getTextContent()
        const items: Item[] = []
        for (const item of content.items) {
          if (!('str' in item) || item.str.trim() === '') continue
          const [, , , , x, y] = item.transform as number[]
          items.push({ text: item.str.trim(), x, y, width: item.width })
        }
        lines.push(...toLines(items))
      }
      if (lines.length === 0) {
        throw new FileImportError(
          'PDF_NO_TEXT_LAYER',
          'Este PDF não tem texto (parece escaneado ou é uma imagem) e não dá para ler. ' +
            'Exporte o arquivo em OFX ou CSV no seu banco.',
        )
      }
      return lines
    } finally {
      await pdf.loadingTask.destroy()
    }
  } catch (error) {
    throw toFileError(error, Boolean(password))
  }
}
