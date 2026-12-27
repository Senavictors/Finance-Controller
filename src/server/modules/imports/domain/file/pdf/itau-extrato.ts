/** Extrato de conta do Itaú em PDF (FC2-F4-02). */
import type { ParsedRowHints, ParseResult, PdfStatementParser } from '../types'
import {
  cents,
  createReport,
  formatDay,
  fullDate,
  MONEY,
  normalizeLine,
  safeDescription,
  signatureScore,
} from './shared'

const HEADER = /lan[çc]amentos\b.*saldo \(r\$\)/i
const ENTRY = new RegExp(String.raw`^(\d{2}/\d{2}/\d{4}) (.+?) (${MONEY})(?: (${MONEY}))?$`)
const BALANCE = /^SALDO (ANTERIOR|DO DIA|FINAL)\b/i
/** Cabeçalhos e rodapés que se repetem a cada página. */
const NOISE = [
  HEADER,
  /^extrato\b/i,
  /^p[áa]gina \d+/i,
  /^\d+ ?\/ ?\d+$/,
  /^per[íi]odo\b/i,
  /^data lan[çc]amentos/i,
]

function classify(description: string, amountCents: number): [string, ParsedRowHints] {
  const bySign = amountCents > 0 ? 'INCOME' : 'EXPENSE'

  if (/^JUROS LIMITE\b/i.test(description)) {
    return [description, { kind: 'INTEREST', categoryHint: 'Juros e encargos' }]
  }
  if (/^IOF\b/i.test(description)) {
    return [description, { kind: 'FEE', categoryHint: 'Impostos e taxas' }]
  }
  if (/^SEGURO CREDITO\b/i.test(description)) return [description, { kind: 'FEE' }]
  if (/^FATURA PAGA\b/i.test(description)) return [description, { kind: 'CARD_PAYMENT' }]
  if (/\bESTORNO\b/i.test(description) && amountCents > 0) {
    return [description, { kind: 'REFUND', categoryHint: 'Estornos' }]
  }

  const pix = /^PIX (TRANSF|QRS) (.+?) ?(?:\d{2}\/\d{2})?$/i.exec(description)
  if (pix) {
    const text = `PIX ${pix[1]} ${pix[2]}`
    if (pix[1].toUpperCase() === 'TRANSF') {
      return [text, { kind: bySign, counterpartyType: 'PERSON' }]
    }
    return [text, { kind: bySign, counterpartyType: 'COMPANY', merchantRaw: pix[2] }]
  }

  const merchant = /^(?:DA|PAY|SISPAG) (.+)$/i.exec(description)
  if (merchant) return [description, { kind: bySign, merchantRaw: merchant[1] }]

  return [description, { kind: bySign }]
}

function parse(lines: readonly string[]): ParseResult {
  const report = createReport()
  let inSection = false
  let running: number | null = null

  lines.forEach((raw, index) => {
    const line = normalizeLine(raw)
    const number = index + 1
    if (line === '') return
    if (HEADER.test(line)) {
      inSection = true
      return
    }
    const match = ENTRY.exec(line)
    if (!match) {
      if (inSection && !NOISE.some((re) => re.test(line))) report.unparsedLine(number)
      return
    }
    const [, day, rawDescription, first, second] = match
    const date = fullDate(day)

    if (BALANCE.test(rawDescription)) {
      const balance = cents(second ?? first)
      if (!/ANTERIOR$/i.test(rawDescription) && running !== null && running !== balance) {
        const when = date ? formatDay(date) : `da linha ${number}`
        report.warn({
          code: 'BALANCE_MISMATCH',
          message: `O saldo do dia ${when} não fecha com os lançamentos.`,
          line: number,
        })
      }
      running = balance
      return
    }

    const amountCents = cents(first)
    if (running !== null) running += amountCents
    if (!date) {
      report.invalidDate(number)
      return
    }
    const [description, hints] = classify(rawDescription, amountCents)
    if (hints.merchantRaw) hints.merchantRaw = safeDescription(hints.merchantRaw)
    report.rows.push({
      date,
      amountCents,
      description: safeDescription(description),
      ...(safeDescription(description) !== rawDescription && { original: rawDescription }),
      ...(second !== undefined && { balanceCents: cents(second) }),
      hints,
    })
  })

  return report.finish('PDF_ITAU_EXTRATO')
}

export const itauExtratoParser: PdfStatementParser = {
  kind: 'PDF_ITAU_EXTRATO',
  detect: (lines) =>
    signatureScore(lines, [
      [/saldo \(r\$\)/i, 0.4],
      [/lan[çc]amentos/i, 0.2],
      [/extrato/i, 0.2],
      [/\bSALDO (ANTERIOR|DO DIA)\b/i, 0.2],
    ]),
  parse,
}
