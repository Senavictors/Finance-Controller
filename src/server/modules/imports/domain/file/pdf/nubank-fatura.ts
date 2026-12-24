/** Fatura de cartão do Nubank em PDF (FC2-F4-02). */
import type { ParsedRowHints, ParsedStatementMeta, ParseResult, PdfStatementParser } from '../types'
import {
  cents,
  checkStatementTotal,
  createReport,
  dateBefore,
  missingStatementDates,
  MONEY,
  MONTH,
  monthNumber,
  normalizeLine,
  safeDescription,
  signatureScore,
  writtenDate,
} from './shared'

const DUE_DATE = new RegExp(String.raw`data d[eo] vencimento:? (\d{2}) (${MONTH}) (\d{4})`, 'i')
const PERIOD = new RegExp(
  String.raw`per[íi]odo vigente:? (\d{2}) (${MONTH}) a (\d{2}) (${MONTH})`,
  'i',
)
const MONEY_FIELDS = [
  [new RegExp(`total a pagar:? (${MONEY})`, 'i'), 'totalCents'],
  [new RegExp(`pagamento m[íi]nimo:? (${MONEY})`, 'i'), 'minPaymentCents'],
  [new RegExp(`limite total(?: do cart[ãa]o)?:? (${MONEY})`, 'i'), 'creditLimitCents'],
  [new RegExp(`limite dispon[íi]vel:? (${MONEY})`, 'i'), 'availableLimitCents'],
] as const
const PREVIOUS_BALANCE = new RegExp(`^(?:saldo|fatura) anterior:? (${MONEY})`, 'i')
const SECTION = /^transa[çc][õo]es\b/i
const ENTRY = new RegExp(
  String.raw`^(\d{2}) (${MONTH}) (?:(?:[•*]{4}|final) ?\d{4} )?(.+?) (${MONEY})$`,
  'i',
)
const NOISE = [
  /^p[áa]gina \d+/i,
  /^\d+( de | ?\/ ?)\d+$/i,
  /^fatura\b/i,
  new RegExp(String.raw`^de \d{2} ${MONTH} a \d{2} ${MONTH}`, 'i'),
]

/** `value` é o valor impresso: positivo é gasto, negativo é crédito. */
function classify(description: string, value: number): ParsedRowHints {
  if (/^pagamento (?:em|recebido)\b/i.test(description)) return { kind: 'CARD_PAYMENT' }
  if (/^estorno\b/i.test(description) || value < 0) return { kind: 'REFUND' }

  const marker = /pix no cr[ée]dito/i.test(description)
    ? ('PIX_CREDIT' as const)
    : /internacional/i.test(description)
      ? ('INTERNATIONAL' as const)
      : undefined
  if (/^juros\b/i.test(description)) return { kind: 'INTEREST', ...(marker && { marker }) }
  if (/^(iof|multa|anuidade)\b/i.test(description)) {
    return { kind: 'FEE', ...(marker && { marker }) }
  }
  const merchant = description.replace(/ ?- ?Parcela \d+\/\d+$/i, '')
  return { kind: 'EXPENSE', merchantRaw: safeDescription(merchant) }
}

function parse(lines: readonly string[]): ParseResult {
  const normalized = lines.map(normalizeLine)
  const statement: ParsedStatementMeta = {}
  let period: RegExpExecArray | null = null
  let previousBalance = 0

  for (const line of normalized) {
    const due = DUE_DATE.exec(line)
    const dueDate = due && writtenDate(due[1], due[2], due[3])
    if (dueDate) statement.dueDate ??= dueDate
    period ??= PERIOD.exec(line)
    for (const [re, field] of MONEY_FIELDS) {
      const match = re.exec(line)
      if (match) statement[field] ??= cents(match[1])
    }
    const previous = PREVIOUS_BALANCE.exec(line)
    if (previous) previousBalance = cents(previous[1])
  }
  const { dueDate } = statement
  if (!dueDate) throw missingStatementDates('o vencimento')

  if (period) {
    const [, startDay, startMonth, endDay, endMonth] = period
    const end = dateBefore(dueDate, Number(endDay), monthNumber(endMonth) ?? 0)
    if (end) {
      const start = dateBefore(end, Number(startDay), monthNumber(startMonth) ?? 0)
      if (start) statement.periodStart = start
      statement.periodEnd = end
    }
  }

  const report = createReport()
  let inSection = false

  normalized.forEach((line, index) => {
    const number = index + 1
    if (SECTION.test(line)) {
      inSection = true
      return
    }
    if (!inSection || line === '') return

    const entry = ENTRY.exec(line)
    if (!entry) {
      if (!NOISE.some((re) => re.test(line))) report.unparsedLine(number)
      return
    }
    const [, day, month, rawDescription, rawValue] = entry
    const date = dateBefore(dueDate, Number(day), monthNumber(month) ?? 0)
    if (!date) return report.invalidDate(number)

    const value = cents(rawValue)
    const hints = classify(rawDescription, value)
    const installment = /\bParcela (\d+)\/(\d+)\b/i.exec(rawDescription)
    if (installment) {
      const [current, total] = [Number(installment[1]), Number(installment[2])]
      if (current >= 1 && current <= total) hints.installment = { current, total }
    }
    report.rows.push({
      date,
      amountCents: (hints.kind === 'CARD_PAYMENT' ? Math.abs(value) : -value) || 0,
      description: safeDescription(rawDescription),
      hints,
    })
  })

  checkStatementTotal(report, statement.totalCents, previousBalance)
  return report.finish('PDF_NUBANK_FATURA', statement)
}

export const nubankFaturaParser: PdfStatementParser = {
  kind: 'PDF_NUBANK_FATURA',
  detect: (lines) =>
    signatureScore(lines, [
      [/data d[eo] vencimento/i, 0.4],
      [/total a pagar/i, 0.3],
      [/fatura/i, 0.1],
      [/^ ?transa[çc][õo]es\b/im, 0.2],
    ]),
  parse,
}
