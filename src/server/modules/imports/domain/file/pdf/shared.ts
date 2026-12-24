/**
 * Peças comuns aos parsers de PDF (FC2-F4-02): dinheiro e datas pt-BR, remoção de dados
 * sensíveis e a coleta de avisos. Domínio puro, sem relógio.
 */
import {
  calendarDate,
  cleanDescription,
  FileImportError,
  parseSignedCents,
  type ImportFileKind,
  type ImportWarning,
  type ParsedRow,
  type ParsedStatementMeta,
  type ParseResult,
} from '../types'

/** Valor pt-BR sem sinal: `1.234,56`. */
export const AMOUNT = String.raw`\d{1,3}(?:\.\d{3})*,\d{2}`
/** Valor com sinal e `R$` opcionais: `-1.234,56`, `R$ 42,90`, `−R$ 3,00`, `+ 10,00`. */
export const MONEY = String.raw`(?:[-+−–]\s?)?(?:R\$\s?)?(?:[-−–]\s?)?${AMOUNT}`

export const MONTHS = [
  'JAN',
  'FEV',
  'MAR',
  'ABR',
  'MAI',
  'JUN',
  'JUL',
  'AGO',
  'SET',
  'OUT',
  'NOV',
  'DEZ',
] as const
export const MONTH = `(?:${MONTHS.join('|')})`

/** Mês abreviado em português (`SET`) para 1 a 12. */
export function monthNumber(abbreviation: string): number | null {
  const at = (MONTHS as readonly string[]).indexOf(abbreviation.toUpperCase())
  return at < 0 ? null : at + 1
}

/** `DD/MM/AAAA` ao meio-dia UTC; `null` se o texto não é uma data que existe. */
export function fullDate(text: string): Date | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text)
  return match ? calendarDate(Number(match[3]), Number(match[2]), Number(match[1])) : null
}

/** `DD MES AAAA` (`15 OUT 2026`). */
export function writtenDate(day: string, month: string, year: string): Date | null {
  const number = monthNumber(month)
  return number ? calendarDate(Number(year), number, Number(day)) : null
}

/**
 * Data sem ano de uma linha de fatura: o ano é o do documento (`reference`, fechamento ou
 * vencimento); dia e mês depois da referência são do ano anterior.
 */
export function dateBefore(reference: Date, day: number, month: number): Date | null {
  const refMonth = reference.getUTCMonth() + 1
  const after = month > refMonth || (month === refMonth && day > reference.getUTCDate())
  const year = reference.getUTCFullYear() - (after ? 1 : 0)
  return calendarDate(year, month, day)
}

/** `DD/MM/AAAA` de uma data já validada, para mensagens. */
export function formatDay(date: Date): string {
  const [year, month, day] = date.toISOString().slice(0, 10).split('-')
  return `${day}/${month}/${year}`
}

export function cents(text: string): number {
  return parseSignedCents(text, ',') ?? 0
}

/** Espaços, tabulações e espaços não separáveis viram um espaço só. */
export function normalizeLine(line: string): string {
  return line.replace(/[\s\u00a0]+/g, ' ').trim()
}

const MASK = String.raw`[\d•*xX]`

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  // e-mail
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  // chave Pix aleatória
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  // CNPJ (mascarado ou não)
  new RegExp(
    String.raw`(?:CNPJ\s*:?\s*)?${MASK}{2}\.${MASK}{3}\.${MASK}{3}/${MASK}{4}-${MASK}{2}`,
    'gi',
  ),
  // raiz de CNPJ solta (o banco escreve antes do nome de empresa individual)
  /\b\d{2}\.\d{3}\.\d{3}\b(?![,/])/g,
  // CPF (mascarado ou não)
  new RegExp(String.raw`(?:CPF\s*:?\s*)?${MASK}{3}\.${MASK}{3}\.${MASK}{3}-${MASK}{2}`, 'gi'),
  // cartão: final mascarado, "final 0000" e número completo
  /(?:[•*]{2,}[\s.-]*)+\d{4}\b/g,
  /\b(?:cart[aã]o\s+)?final\s*:?\s*\d{4}\b/gi,
  /\b(?:\d{4}[ .-]){3}\d{1,7}\b/g,
  // telefone usado como chave Pix
  /\+55\s?\(?\d{2}\)?\s?9?\d{4}-?\d{4}\b/g,
  // agência e conta
  /\b(?:ag[eê]ncia|ag\.?)\s*(?::\s*\d+|\s\d{3,})(?:-[\dxX])?/gi,
  /\b(?:conta(?:\s+corrente)?|c\/c|cc)\s*(?::\s*\d+(?:-[\dxX])?|\s\d+-[\dxX]|\s\d{4,})/gi,
  /\b\d{4,}-[\dxX]\b/g,
  // documento sem pontuação e números longos
  /\b\d{11,}\b/g,
]

/** Remove CPF/CNPJ, agência, conta, cartão, chave Pix e e-mail de uma descrição (RN-05). */
export function stripSensitive(description: string): string {
  return SENSITIVE_PATTERNS.reduce((text, pattern) => text.replace(pattern, ' '), description)
    .replace(/[•*]{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?: [-–])+(?= [-–] )/g, '')
    .replace(/^[\s\-–]+|[\s\-–]+$/g, '')
}

export function safeDescription(raw: string): string {
  return cleanDescription(stripSensitive(raw))
}

const MAX_UNPARSED_RATIO = 0.05

/** Junta linhas lidas e avisos de um documento. Nenhuma mensagem carrega conteúdo do arquivo. */
export function createReport() {
  const rows: ParsedRow[] = []
  const warnings: ImportWarning[] = []
  let unparsed = 0
  let rowErrors = 0

  return {
    rows,
    warn(warning: ImportWarning): void {
      warnings.push(warning)
    },
    unparsedLine(line: number): void {
      unparsed += 1
      warnings.push({
        code: 'UNPARSED_LINE',
        message: `A linha ${line} parece ser um lançamento e não foi entendida.`,
        line,
      })
    },
    invalidDate(line: number): void {
      rowErrors += 1
      warnings.push({ code: 'ROW_ERROR', message: `Data inválida na linha ${line}.`, line })
    },
    finish(kind: ImportFileKind, statement?: ParsedStatementMeta): ParseResult {
      const total = rows.length + unparsed + rowErrors
      if (total > 0 && unparsed / total > MAX_UNPARSED_RATIO) {
        warnings.push({
          code: 'LOW_PARSE_CONFIDENCE',
          message: 'Muitas linhas não foram entendidas. Confira o resultado com o documento.',
        })
      }
      if (rows.length === 0) {
        warnings.push({ code: 'NO_ROWS', message: 'Nenhum lançamento encontrado no PDF.' })
      }
      return { kind, rows, warnings, unparsedLines: unparsed, ...(statement && { statement }) }
    },
  }
}

export type Report = ReturnType<typeof createReport>

/** Fatura sem as datas que a identificam: erro, nada é gravado (RN-08). */
export function missingStatementDates(what: string): FileImportError {
  return new FileImportError(
    'PDF_LAYOUT_UNRECOGNIZED',
    `Não encontrei ${what} na fatura. O layout pode ter mudado; exporte OFX ou CSV no banco.`,
  )
}

/** Confere o total da fatura: compras e encargos menos créditos, mais o saldo anterior. */
export function checkStatementTotal(
  report: Report,
  totalCents: number | undefined,
  previousBalanceCents: number,
): void {
  const computed = report.rows.reduce((sum, row) => sum - row.amountCents, previousBalanceCents)
  if (totalCents === undefined) {
    report.warn({
      code: 'TOTAL_MISMATCH',
      message: 'Total da fatura não encontrado; não foi possível conferir os lançamentos.',
    })
  } else if (computed !== totalCents) {
    report.warn({
      code: 'TOTAL_MISMATCH',
      message: 'A soma dos lançamentos não fecha com o total da fatura.',
    })
  }
}

/** Soma os pesos das assinaturas presentes no texto, até 1. */
export function signatureScore(
  lines: readonly string[],
  signatures: ReadonlyArray<readonly [RegExp, number]>,
): number {
  const text = lines.map(normalizeLine).join('\n')
  const score = signatures.reduce((sum, [re, weight]) => sum + (re.test(text) ? weight : 0), 0)
  return Math.min(1, Math.round(score * 100) / 100)
}
