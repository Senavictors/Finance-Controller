/** Detecção e leitura das linhas de um PDF do Itaú ou do Nubank (FC2-F4-02). */
import {
  FileImportError,
  type ParseResult,
  type PdfImportKind,
  type PdfStatementParser,
} from '../types'
import { itauExtratoParser } from './itau-extrato'
import { itauFaturaParser } from './itau-fatura'
import { nubankExtratoParser } from './nubank-extrato'
import { nubankFaturaParser } from './nubank-fatura'

export const PDF_PARSERS: readonly PdfStatementParser[] = [
  itauExtratoParser,
  itauFaturaParser,
  nubankExtratoParser,
  nubankFaturaParser,
]

const MIN_CONFIDENCE = 0.6

function unrecognized(): FileImportError {
  return new FileImportError(
    'PDF_LAYOUT_UNRECOGNIZED',
    'Este PDF não bate com um layout conhecido (extrato ou fatura do Itaú ou do Nubank). ' +
      'Exporte o arquivo em OFX ou CSV no seu banco e importe de novo.',
  )
}

function detectParser(lines: readonly string[]): PdfStatementParser {
  const [best, second] = PDF_PARSERS.map((parser) => ({
    parser,
    score: parser.detect(lines),
  })).sort((a, b) => b.score - a.score)
  if (best.score < MIN_CONFIDENCE || best.score === second.score) throw unrecognized()
  return best.parser
}

/** `forcedKind` pula a detecção. */
export function parsePdfLines(lines: readonly string[], forcedKind?: PdfImportKind): ParseResult {
  const parser = forcedKind
    ? PDF_PARSERS.find((candidate) => candidate.kind === forcedKind)
    : detectParser(lines)
  if (!parser) throw unrecognized()
  return parser.parse(lines)
}
