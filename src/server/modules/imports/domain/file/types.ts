/**
 * Contrato da importação de arquivos (FC2-F4-01, FC2-F4-02). Os parsers de OFX, CSV e PDF
 * devolvem `ParseResult`; `rows-to-entries` traduz as linhas para o lote normalizado
 * (`ImportEntryInput`, ADR-033) e quem grava é sempre `importEntries`. Domínio puro: sem banco,
 * sem disco, sem relógio.
 */

export const IMPORT_FILE_KINDS = [
  'OFX',
  'CSV',
  'PDF_ITAU_EXTRATO',
  'PDF_ITAU_FATURA',
  'PDF_NUBANK_EXTRATO',
  'PDF_NUBANK_FATURA',
] as const
/** Mesmo conjunto do enum `ImportKind` do schema. */
export type ImportFileKind = (typeof IMPORT_FILE_KINDS)[number]
export type PdfImportKind = Extract<ImportFileKind, `PDF_${string}`>

/** Limite do arquivo enviado (o corpo de função serverless fica em torno de 4,5 MB). */
export const MAX_IMPORT_FILE_BYTES = 4 * 1024 * 1024
/** Acima disso o PDF não é lido (custo de CPU). */
export const MAX_PDF_PAGES = 30
export const MAX_ROW_DESCRIPTION = 200

export type ParsedRowKind =
  | 'EXPENSE'
  | 'INCOME'
  /** Estorno ou crédito que abate um gasto (não é renda). */
  | 'REFUND'
  /** Movimento entre contas próprias. */
  | 'TRANSFER'
  /** Pagamento de fatura (na conta) ou pagamento recebido (na fatura). */
  | 'CARD_PAYMENT'
  | 'FEE'
  | 'INTEREST'

export interface ParsedRowHints {
  kind?: ParsedRowKind
  merchantRaw?: string
  counterpartyType?: 'PERSON' | 'COMPANY'
  installment?: { current: number; total: number }
  /** `DEBT_DISBURSEMENT` e `PIX_CREDIT` com valor positivo são dinheiro emprestado, não renda. */
  marker?: 'DEBT_DISBURSEMENT' | 'PIX_CREDIT' | 'INTERNATIONAL'
  city?: string
  /** Nome de categoria sugerido pelo arquivo; só vale se existir uma categoria com esse nome. */
  categoryHint?: string
}

export interface ParsedRow {
  /**
   * Texto da linha antes da remoção de dados sensíveis, só quando difere. Vive em memória, para
   * reconhecer o próprio dono (FC2-EX-21): nunca é gravado, registrado nem devolvido.
   */
  original?: string
  /** Dia do lançamento ao meio-dia UTC (ADR-002). */
  date: Date
  /** Centavos inteiros com sinal: saída < 0, entrada > 0. Em fatura, compra é negativa. */
  amountCents: number
  /** Texto limpo: sem caracteres de controle, espaços colapsados, até 200 caracteres. */
  description: string
  /** Saldo depois da linha, quando o arquivo traz. */
  balanceCents?: number
  /** Identificador do arquivo (FITID do OFX). Só diagnóstico: não entra na chave de dedupe. */
  externalId?: string
  hints?: ParsedRowHints
}

export const IMPORT_WARNING_CODES = [
  'ZERO_AMOUNT',
  'ROW_ERROR',
  'UNPARSED_LINE',
  'LOW_PARSE_CONFIDENCE',
  'BALANCE_MISMATCH',
  'TOTAL_MISMATCH',
  'DAY_TOTAL_MISMATCH',
  'FUTURE_SECTION_IGNORED',
  'NO_ROWS',
  'HINT_IGNORED',
  'LEDGER_BALANCE',
  'NON_SPENDING_IGNORED',
  'UNCATEGORIZED',
  'SIGN_INVERTED',
  'SAVED_MAPPING',
  'ALREADY_IMPORTED',
] as const
export type ImportWarningCode = 'CARD_NOT_CONFIGURED' | (typeof IMPORT_WARNING_CODES)[number]

/**
 * Aviso de leitura. `message` é em português e nunca carrega conteúdo do arquivo (descrição,
 * valor, nome): só o que aconteceu e, quando ajuda, o número da linha ou a data.
 */
export interface ImportWarning {
  code: ImportWarningCode
  message: string
  line?: number
}

/** Resumo de fatura, preenchido só pelos parsers de fatura. */
export interface ParsedStatementMeta {
  closingDate?: Date
  dueDate?: Date
  periodStart?: Date
  periodEnd?: Date
  totalCents?: number
  minPaymentCents?: number
  creditLimitCents?: number
  availableLimitCents?: number
}

export interface ParseResult {
  kind: ImportFileKind
  rows: ParsedRow[]
  warnings: ImportWarning[]
  /** Linhas do arquivo que deveriam ser lançamento e não foram entendidas. */
  unparsedLines?: number
  statement?: ParsedStatementMeta
}

/** Parser de PDF: função pura sobre as linhas de texto já extraídas (FC2-F4-02). */
export interface PdfStatementParser {
  kind: PdfImportKind
  /** Confiança de 0 a 1, pelas assinaturas de texto do emissor e do tipo de documento. */
  detect(lines: readonly string[]): number
  parse(lines: readonly string[]): ParseResult
}

export const FILE_IMPORT_ERROR_CODES = [
  'FILE_EMPTY',
  'FILE_TOO_LARGE',
  'FORMAT_NOT_RECOGNIZED',
  'MAPPING_REQUIRED',
  'MAPPING_INVALID',
  'PDF_PASSWORD_REQUIRED',
  'PDF_PASSWORD_INVALID',
  'PDF_NO_TEXT_LAYER',
  'PDF_TOO_LARGE',
  'PDF_UNREADABLE',
  'PDF_LAYOUT_UNRECOGNIZED',
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_KIND_MISMATCH',
  'NO_ROWS',
] as const
export type FileImportErrorCode = (typeof FILE_IMPORT_ERROR_CODES)[number]

/**
 * Erro de leitura do arquivo, com código estável (a tela depende dele) e mensagem em português
 * pronta para o dono. `details` nunca vai para log.
 */
export class FileImportError extends Error {
  readonly code: FileImportErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: FileImportErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'FileImportError'
    this.code = code
    this.details = details
  }
}

export function isFileImportError(error: unknown): error is FileImportError {
  return error instanceof FileImportError
}

/** Dia de calendário ao meio-dia UTC; `null` se a data não existe (ex.: 31/02). */
export function calendarDate(year: number, month: number, day: number): Date | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  const date = new Date(Date.UTC(year, month - 1, day, 12))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return date
}

/** Limpa a descrição de uma linha: sem controle, espaços colapsados, até 200 caracteres. */
export function cleanDescription(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ROW_DESCRIPTION)
}

/**
 * Converte dinheiro em texto para centavos inteiros com sinal, sem ponto flutuante.
 * Aceita `1.234,56`, `-42,90`, `R$ 42,90`, `(42,90)`, `42.90`, `1,234.56`, `+ 10,00`, `10`.
 * `decimal` força o separador decimal; sem ele, vale o último separador seguido de 1 ou 2
 * dígitos. Devolve `null` se o texto não for um valor.
 */
export function parseSignedCents(raw: string, decimal?: ',' | '.'): number | null {
  let text = raw.replace(/\s|R\$|\u00a0/gi, '')
  if (text === '') return null
  let negative = false
  if (/^\(.*\)$/.test(text)) {
    negative = true
    text = text.slice(1, -1)
  }
  if (/^[-\u2212\u2013]/.test(text) || /[-\u2212\u2013]$/.test(text)) {
    negative = !negative
    text = text.replace(/^[-\u2212\u2013]|[-\u2212\u2013]$/g, '')
  } else if (text.startsWith('+')) {
    text = text.slice(1)
  }
  if (!/^\d[\d.,]*$/.test(text)) return null

  let separator: ',' | '.' | null = decimal ?? null
  if (!separator) {
    const match = /[.,](\d{1,2})$/.exec(text)
    separator = match ? (text[match.index] as ',' | '.') : null
  }
  let whole = text
  let fraction = ''
  if (separator) {
    const at = text.lastIndexOf(separator)
    if (at >= 0) {
      whole = text.slice(0, at)
      fraction = text.slice(at + 1)
    }
  }
  // Separador de milhar só vale em grupos de três e diferente do decimal: sem isso, `42.90` com
  // vírgula decimal viraria 4.290,00 em silêncio.
  if (/[.,]/.test(whole)) {
    if (!/^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(whole)) return null
    if (separator && whole.includes(separator)) return null
  }
  whole = whole.replace(/[.,]/g, '')
  if (!/^\d*$/.test(whole) || !/^\d{0,2}$/.test(fraction)) return null
  if (whole === '' && fraction === '') return null
  const cents = Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0') || '0')
  if (!Number.isSafeInteger(cents)) return null
  // `-0,00` é zero, não zero negativo.
  return negative && cents !== 0 ? -cents : cents
}
