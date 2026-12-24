/** Fatura de cartão do Itaú em PDF (FC2-F4-02). */
import type {
  ParsedRow,
  ParsedRowHints,
  ParsedStatementMeta,
  ParseResult,
  PdfStatementParser,
} from '../types'
import {
  cents,
  checkStatementTotal,
  createReport,
  dateBefore,
  fullDate,
  missingStatementDates,
  MONEY,
  normalizeLine,
  safeDescription,
  signatureScore,
} from './shared'

type Section = 'payments' | 'purchases' | 'international' | 'products' | 'charges' | 'future'

const SECTIONS: ReadonlyArray<readonly [RegExp, Section]> = [
  [/^pagamentos efetuados$/i, 'payments'],
  [/^lan[çc]amentos:? compras e saques/i, 'purchases'],
  [/^lan[çc]amentos internacionais/i, 'international'],
  [/^lan[çc]amentos:? produtos e servi[çc]os/i, 'products'],
  [/^encargos financeiros$/i, 'charges'],
  [/pr[óo]ximas faturas/i, 'future'],
]

const DATE_FIELDS = [
  [/\bvencimento:? (\d{2}\/\d{2}\/\d{4})/i, 'dueDate'],
  [/\bfechamento:? (\d{2}\/\d{2}\/\d{4})/i, 'closingDate'],
] as const
const MONEY_FIELDS = [
  [new RegExp(`total desta fatura:? (${MONEY})`, 'i'), 'totalCents'],
  [new RegExp(`pagamento m[íi]nimo:? (${MONEY})`, 'i'), 'minPaymentCents'],
  [new RegExp(`limite total(?: de cr[ée]dito)?:? (${MONEY})`, 'i'), 'creditLimitCents'],
  [new RegExp(`limite dispon[íi]vel:? (${MONEY})`, 'i'), 'availableLimitCents'],
] as const
const PREVIOUS_BALANCE = new RegExp(`^(?:saldo da )?fatura anterior:? (${MONEY})`, 'i')

const ENTRY = new RegExp(String.raw`^(\d{2})/(\d{2}) (.+?)(?: (\d{2})/(\d{2}))? (${MONEY})$`)
const FOREIGN = new RegExp(
  String.raw`^(\d{2})/(\d{2}) (.+?) [A-Z]{3} ${MONEY} cota[çc][ãa]o (?:R\$ ?)?\d+,\d{2,4} (${MONEY})$`,
  'i',
)
const UNDATED = new RegExp(`^(.+?) (${MONEY})$`)
const CATEGORY = /^([\p{Lu} &/-]+?) \.([\p{Lu} .'-]+)$/u
const NOISE = [
  /^p[áa]gina \d+/i,
  /^\d+ ?\/ ?\d+$/,
  /^(sub)?total\b/i,
  /^data (estabelecimento|descri[çc][ãa]o|lan[çc]amento)/i,
  /^resumo da fatura/i,
]

function readSummary(line: string, statement: ParsedStatementMeta): boolean {
  let found = false
  for (const [re, field] of DATE_FIELDS) {
    const match = re.exec(line)
    const date = match ? fullDate(match[1]) : null
    if (!date) continue
    statement[field] ??= date
    found = true
  }
  for (const [re, field] of MONEY_FIELDS) {
    const match = re.exec(line)
    if (!match) continue
    statement[field] ??= cents(match[1])
    found = true
  }
  return found
}

/** `value` é o valor impresso: positivo é gasto, negativo é crédito. */
function classify(section: Section, description: string, value: number): ParsedRowHints {
  if (section === 'payments') return { kind: 'CARD_PAYMENT' }
  if (value < 0) return { kind: 'REFUND' }
  if (section === 'charges') return { kind: /juros/i.test(description) ? 'INTEREST' : 'FEE' }
  if (/^IOF\b/i.test(description)) {
    return { kind: 'FEE', ...(/internacional/i.test(description) && { marker: 'INTERNATIONAL' }) }
  }
  if (/juros/i.test(description)) return { kind: 'INTEREST' }
  if (section === 'products' && /anuidade|seguro|tarifa/i.test(description)) return { kind: 'FEE' }
  return {
    kind: 'EXPENSE',
    merchantRaw: safeDescription(description),
    ...(section === 'international' && { marker: 'INTERNATIONAL' }),
  }
}

function parse(lines: readonly string[]): ParseResult {
  const normalized = lines.map(normalizeLine)
  const statement: ParsedStatementMeta = {}
  let previousBalance = 0

  // O resumo é lido antes: o ano das linhas depende do fechamento.
  let inFuture = false
  for (const line of normalized) {
    const section = SECTIONS.find(([re]) => re.test(line))?.[1]
    if (section) inFuture = section === 'future'
    if (inFuture) continue
    readSummary(line, statement)
    const previous = PREVIOUS_BALANCE.exec(line)
    if (previous) previousBalance = cents(previous[1])
  }
  const { closingDate, dueDate } = statement
  if (!dueDate) throw missingStatementDates('o vencimento')
  if (!closingDate) throw missingStatementDates('a data de fechamento')

  const report = createReport()
  let section: Section | null = null
  let futureWarned = false
  /** Última compra, à espera da linha `CATEGORIA .CIDADE`. */
  let awaitingCategory: ParsedRow | null = null
  let lastForeignDate: Date | null = null

  const push = (date: Date, description: string, value: number, hints: ParsedRowHints) => {
    const row: ParsedRow = {
      date,
      // `|| 0` evita o -0 em linhas zeradas.
      amountCents: (section === 'payments' ? Math.abs(value) : -value) || 0,
      description: safeDescription(description),
      hints,
    }
    report.rows.push(row)
    return row
  }

  normalized.forEach((line, index) => {
    const number = index + 1
    if (line === '') return
    const header = SECTIONS.find(([re]) => re.test(line))?.[1]
    if (header) {
      section = header
      awaitingCategory = null
      if (header === 'future' && !futureWarned) {
        futureWarned = true
        report.warn({
          code: 'FUTURE_SECTION_IGNORED',
          message: 'As parcelas das próximas faturas foram ignoradas.',
          line: number,
        })
      }
      return
    }
    if (section === null || section === 'future') return

    const previousRow = awaitingCategory
    awaitingCategory = null
    const category = CATEGORY.exec(line)
    if (category && previousRow) {
      previousRow.hints = {
        ...previousRow.hints,
        categoryHint: category[1].trim(),
        city: category[2].trim(),
      }
      return
    }

    if (section === 'international') {
      const foreign = FOREIGN.exec(line)
      if (foreign) {
        const [, day, month, description, value] = foreign
        const date = dateBefore(closingDate, Number(day), Number(month))
        if (!date) return report.invalidDate(number)
        lastForeignDate = date
        awaitingCategory = push(
          date,
          description,
          cents(value),
          classify(section, description, cents(value)),
        )
        return
      }
    }

    const entry = ENTRY.exec(line)
    if (entry) {
      const [, day, month, name, current, total, rawValue] = entry
      const date = dateBefore(closingDate, Number(day), Number(month))
      if (!date) return report.invalidDate(number)
      const value = cents(rawValue)
      const hints = classify(section, name, value)
      let description = name
      if (current !== undefined) {
        // A parcela fica na descrição: a data é a da compra e se repete a cada fatura.
        description = `${name} ${current}/${total}`
        const installment = { current: Number(current), total: Number(total) }
        if (installment.current >= 1 && installment.current <= installment.total) {
          hints.installment = installment
        }
      }
      const row = push(date, description, value, hints)
      if (section !== 'payments' && section !== 'charges') awaitingCategory = row
      return
    }

    if (readSummary(line, {}) || PREVIOUS_BALANCE.test(line) || NOISE.some((re) => re.test(line))) {
      return
    }

    // IOF internacional e encargos podem vir sem data.
    const undated = UNDATED.exec(line)
    if (undated && (section === 'charges' || /^IOF\b/i.test(undated[1]))) {
      const [, description, rawValue] = undated
      const value = cents(rawValue)
      const date = (section === 'international' && lastForeignDate) || closingDate
      push(date, description, value, classify(section, description, value))
      return
    }

    report.unparsedLine(number)
  })

  checkStatementTotal(report, statement.totalCents, previousBalance)
  return report.finish('PDF_ITAU_FATURA', statement)
}

export const itauFaturaParser: PdfStatementParser = {
  kind: 'PDF_ITAU_FATURA',
  detect: (lines) =>
    signatureScore(lines, [
      [/resumo da fatura|total desta fatura/i, 0.4],
      [/vencimento/i, 0.2],
      [/encargos/i, 0.2],
      [/lan[çc]amentos:? compras e saques|^pagamentos efetuados$/im, 0.2],
    ]),
  parse,
}
