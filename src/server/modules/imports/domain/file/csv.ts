/** Leitura de CSV (RFC 4180), sugestão de mapeamento e parser. Domínio puro, sem dependências. */
import { csvMappingSchema, type CsvMapping } from './csv-mapping'
import {
  FileImportError,
  calendarDate,
  cleanDescription,
  parseSignedCents,
  type ImportWarning,
  type ParseResult,
  type ParsedRow,
} from './types'

export type CsvDelimiter = CsvMapping['delimiter']

const SAMPLE_SIZE = 5
/** Fração mínima de linhas com o mesmo número de colunas (e de datas no mesmo formato). */
const CONSISTENCY = 0.8

/** UTF-8; se os bytes não forem UTF-8 válido, windows-1252. */
export function decodeText(bytes: Uint8Array, encoding?: CsvMapping['encoding']): string {
  if (encoding !== 'windows-1252') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      // cai para windows-1252
    }
  }
  return new TextDecoder('windows-1252').decode(bytes)
}

/**
 * Divide o texto em registros e campos. Aspas só abrem no começo do campo; dentro delas valem
 * delimitador, quebra de linha e aspas duplicadas. Linhas em branco no fim são descartadas.
 */
export function readCsv(text: string, delimiter: string): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let field = ''
  let quoted = false
  let fieldStart = true

  for (let at = text.charCodeAt(0) === 0xfeff ? 1 : 0; at < text.length; at += 1) {
    const char = text[at]!
    if (quoted) {
      if (char !== '"') field += char
      else if (text[at + 1] === '"') {
        field += '"'
        at += 1
      } else quoted = false
    } else if (char === '"' && fieldStart) {
      quoted = true
      fieldStart = false
    } else if (char === delimiter) {
      record.push(field)
      field = ''
      fieldStart = true
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at += 1
      record.push(field)
      records.push(record)
      record = []
      field = ''
      fieldStart = true
    } else {
      field += char
      fieldStart = false
    }
  }
  if (!fieldStart || record.length > 0) {
    record.push(field)
    records.push(record)
  }
  while (records.length > 0 && isBlank(records[records.length - 1]!)) records.pop()
  return records
}

function isBlank(record: readonly string[]): boolean {
  return record.every((cell) => cell.trim() === '')
}

/** Fração das linhas preenchidas que têm o número de colunas mais comum (mínimo 2 colunas). */
function consistencyOf(text: string, delimiter: CsvDelimiter): number {
  const records = readCsv(text, delimiter).filter((record) => !isBlank(record))
  if (records.length < 2) return 0
  const sizes = new Map<number, number>()
  for (const record of records) {
    if (record.length > 1) sizes.set(record.length, (sizes.get(record.length) ?? 0) + 1)
  }
  return Math.max(0, ...sizes.values()) / records.length
}

/**
 * Delimitador consistente em pelo menos 80% das linhas, ou `null`. `;` e tabulação têm
 * preferência: a vírgula também aparece como separador decimal.
 */
export function detectDelimiter(text: string): CsvDelimiter | null {
  const semicolon = consistencyOf(text, ';')
  const tab = consistencyOf(text, '\t')
  if (Math.max(semicolon, tab) >= CONSISTENCY) return semicolon >= tab ? ';' : '\t'
  return consistencyOf(text, ',') >= CONSISTENCY ? ',' : null
}

function plain(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
}

function findColumn(headers: readonly string[], patterns: RegExp[], taken: number[]): number {
  for (const pattern of patterns) {
    const index = headers.findIndex((header, at) => !taken.includes(at) && pattern.test(header))
    if (index >= 0) return index
  }
  return -1
}

function headerColumns(record: readonly string[]) {
  const headers = record.map(plain)
  const date = findColumn(headers, [/^data\b/, /\bdata\b/, /\bdate\b/], [])
  const description = findColumn(
    headers,
    [/descri/, /historico/, /\bmemo\b/, /\btitle\b/, /lancamento/],
    [date],
  )
  const used = [date, description]
  const debit = findColumn(headers, [/debito/], used)
  const credit = findColumn(headers, [/credito/], used)
  const amount = findColumn(headers, [/^valor\b/, /\bvalor\b/, /\bamount\b/], used)
  const type = findColumn(headers, [/^tipo\b/, /^type$/, /^d\/c$/], used)
  return { date, description, debit, credit, amount, type }
}

const DATE_SHAPES: [CsvMapping['dateFormat'], RegExp][] = [
  ['dd/MM/yyyy', /^\d{1,2}\/\d{1,2}\/\d{4}(?:\s.*)?$/],
  ['yyyy-MM-dd', /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/],
  ['dd/MM/yy', /^\d{1,2}\/\d{1,2}\/\d{2}(?:\s.*)?$/],
]

function detectDateFormat(values: readonly string[]): CsvMapping['dateFormat'] | null {
  if (values.length === 0) return null
  const found = DATE_SHAPES.find(
    ([, shape]) => values.filter((v) => shape.test(v)).length / values.length >= CONSISTENCY,
  )
  return found ? found[0] : null
}

/** `null` quando as amostras se contradizem. Sem casas decimais, decide pelo delimitador. */
function detectDecimal(values: readonly string[], delimiter: CsvDelimiter): ',' | '.' | null {
  const found = new Set<string>()
  for (const value of values) {
    const match = /([.,])\d{1,2}\D*$/.exec(value)
    if (match) found.add(match[1]!)
  }
  if (found.size > 1) return null
  const [only] = found
  if (only) return only as ',' | '.'
  return delimiter === ';' ? ',' : '.'
}

export interface CsvSuggestion {
  /** `null` quando não dá para sugerir com segurança. */
  mapping: CsvMapping | null
  headers: string[]
  sampleRows: string[][]
  /** A primeira linha útil é cabeçalho? Sem isso a tela perderia a primeira transação. */
  hasHeader: boolean
  /** Linhas antes da primeira linha útil (preâmbulo do banco). */
  skipRows: number
}

/**
 * Sem cabeçalho reconhecido, a tabela começa na primeira linha com o número de colunas mais comum
 * (mínimo 2): o que vem antes é preâmbulo do banco (nome, período), que tem menos colunas.
 */
function firstTableRow(records: readonly string[][]): number {
  const width = (record: readonly string[]) =>
    isBlank(record as string[]) ? 0 : record.filter((cell) => cell.trim() !== '').length
  const counts = new Map<number, number>()
  for (const record of records) {
    const size = record.length
    if (width(record) >= 2) counts.set(size, (counts.get(size) ?? 0) + 1)
  }
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0]
  // Preâmbulo com a largura da tabela ("Titular;NOME;") tem menos células preenchidas que os dados.
  const filled = new Map<number, number>()
  for (const record of records) {
    if (record.length === common) filled.set(width(record), (filled.get(width(record)) ?? 0) + 1)
  }
  const usual = [...filled.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 2
  const at = records.findIndex((record) =>
    common === undefined
      ? !isBlank(record as string[])
      : record.length === common && width(record) >= Math.max(2, usual),
  )
  return Math.max(0, at)
}

/** Sugere o mapeamento pelos nomes do cabeçalho e pelas amostras; o dono confirma na tela. */
export function suggestCsvMapping(text: string): CsvSuggestion {
  const delimiter = detectDelimiter(text)
  const records = readCsv(text, delimiter ?? ';')
  const headerAt = records.slice(0, 20).findIndex((record) => {
    const found = headerColumns(record)
    return found.date >= 0 && (found.description >= 0 || found.amount >= 0)
  })
  const start = headerAt >= 0 ? headerAt : firstTableRow(records)
  // Sem cabeçalho, a primeira linha já é dado e entra na amostra.
  const headerless =
    headerAt < 0 && (records[start] ?? []).some((cell) => detectDateFormat([cell.trim()]) !== null)
  const headers = (records[start] ?? []).map((cell) => cell.trim())
  const data = records.slice(headerless ? start : start + 1).filter((record) => !isBlank(record))
  const suggestion: CsvSuggestion = {
    mapping: null,
    headers,
    sampleRows: data.slice(0, SAMPLE_SIZE),
    hasHeader: !headerless,
    skipRows: start,
  }
  if (!delimiter || headerAt < 0) return suggestion

  const columns = headerColumns(headers)
  const splitColumns = columns.debit >= 0 && columns.credit >= 0
  if (columns.date < 0 || columns.description < 0 || (!splitColumns && columns.amount < 0)) {
    return suggestion
  }

  const valuesOf = (at: number) =>
    data.map((record) => (record[at] ?? '').trim()).filter((value) => value !== '')
  const dateFormat = detectDateFormat(valuesOf(columns.date))
  const amounts = splitColumns
    ? [...valuesOf(columns.debit), ...valuesOf(columns.credit)]
    : valuesOf(columns.amount)
  const decimalSeparator = detectDecimal(amounts, delimiter)
  if (!dateFormat || !decimalSeparator || amounts.length === 0) return suggestion

  const base = {
    delimiter,
    encoding: 'utf-8' as const,
    skipRows: headerAt,
    hasHeader: true,
    dateColumn: columns.date,
    dateFormat,
    descriptionColumn: columns.description,
    invertSign: false,
    decimalSeparator,
  }
  if (splitColumns) {
    suggestion.mapping = {
      ...base,
      amountMode: 'DEBIT_CREDIT',
      debitColumn: columns.debit,
      creditColumn: columns.credit,
    }
    return suggestion
  }

  // Valores todos sem sinal com uma coluna de tipo: o sentido está no tipo.
  const unsigned = !amounts.some((value) => /[-\u2212\u2013(]/.test(value))
  const debitValues =
    columns.type >= 0
      ? [...new Set(valuesOf(columns.type))].filter((v) =>
          /^(d|debito|debit|saida)$/.test(plain(v)),
        )
      : []
  suggestion.mapping =
    unsigned && debitValues.length > 0
      ? {
          ...base,
          amountMode: 'ABS_WITH_TYPE',
          amountColumn: columns.amount,
          typeColumn: columns.type,
          typeDebitValues: debitValues,
        }
      : { ...base, amountMode: 'SIGNED', amountColumn: columns.amount }
  return suggestion
}

function parseCsvDate(value: string, format: CsvMapping['dateFormat']): Date | null {
  const text = value.trim()
  if (!DATE_SHAPES.find(([name]) => name === format)![1].test(text)) return null
  const [first, second, third] = text.split(/[T\s]/)[0]!.split(/[/-]/).map(Number) as [
    number,
    number,
    number,
  ]
  if (format === 'yyyy-MM-dd') return calendarDate(first, second, third)
  return calendarDate(format === 'dd/MM/yy' ? 2000 + third : third, second, first)
}

function amountOf(record: readonly string[], mapping: CsvMapping): number | null {
  const cell = (at: number | undefined) => (at === undefined ? '' : (record[at] ?? '').trim())
  const parse = (text: string) => parseSignedCents(text, mapping.decimalSeparator)

  if (mapping.amountMode === 'SIGNED') return parse(cell(mapping.amountColumn))

  if (mapping.amountMode === 'DEBIT_CREDIT') {
    const debitText = cell(mapping.debitColumn)
    const creditText = cell(mapping.creditColumn)
    if (debitText === '' && creditText === '') return null
    const debit = debitText === '' ? 0 : parse(debitText)
    const credit = creditText === '' ? 0 : parse(creditText)
    // As duas colunas preenchidas com valor é ambíguo.
    if (debit === null || credit === null || (debit !== 0 && credit !== 0)) return null
    return Math.abs(credit) - Math.abs(debit)
  }

  const amount = parse(cell(mapping.amountColumn))
  const type = plain(cell(mapping.typeColumn))
  if (amount === null || type === '') return null
  const isDebit = (mapping.typeDebitValues ?? []).some((value) => plain(value) === type)
  return isDebit ? -Math.abs(amount) : Math.abs(amount)
}

/** Lê o CSV com o mapeamento informado. Linha ruim vira aviso `ROW_ERROR` e as demais seguem. */
export function parseCsv(bytes: Uint8Array, mapping: CsvMapping): ParseResult {
  const checked = csvMappingSchema.safeParse(mapping)
  if (!checked.success) {
    throw new FileImportError('MAPPING_INVALID', 'O mapeamento das colunas do CSV está incompleto.')
  }
  const config = checked.data
  const records = readCsv(decodeText(bytes, config.encoding), config.delimiter)
  const first = config.skipRows + (config.hasHeader ? 1 : 0)
  const rows: ParsedRow[] = []
  const warnings: ImportWarning[] = []
  let failed = 0

  records.slice(first).forEach((record, index) => {
    if (isBlank(record)) return
    const line = first + index + 1
    const date = parseCsvDate(record[config.dateColumn] ?? '', config.dateFormat)
    const amount = amountOf(record, config)
    if (!date || amount === null) {
      failed += 1
      warnings.push({
        code: 'ROW_ERROR',
        message: `Linha ${line}: data ou valor inválido; ficou de fora.`,
        line,
      })
      return
    }
    rows.push({
      date,
      // `|| 0` evita o zero negativo.
      amountCents: (config.invertSign ? -amount : amount) || 0,
      description: cleanDescription(record[config.descriptionColumn] ?? '') || 'Sem descrição',
    })
  })

  if (rows.length === 0) {
    warnings.push({ code: 'NO_ROWS', message: 'Nenhum lançamento foi lido do arquivo.' })
  }
  return { kind: 'CSV', rows, warnings, unparsedLines: failed }
}
