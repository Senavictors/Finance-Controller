/** Extrato de conta do Nubank em PDF (FC2-F4-02). Os valores vêm sem sinal, por blocos de dia. */
import type { ParsedRowHints, ParseResult, PdfStatementParser } from '../types'
import {
  cents,
  createReport,
  formatDay,
  MONEY,
  MONTH,
  normalizeLine,
  safeDescription,
  signatureScore,
  writtenDate,
} from './shared'

interface Day {
  date: Date
  line: number
  declaredIn?: number
  declaredOut?: number
  in: number
  out: number
}

const DAY_HEADER = new RegExp(String.raw`^(\d{2}) (${MONTH}) (\d{4})\b ?(.*)$`, 'i')
const DAY_TOTAL = new RegExp(`^total de (entradas|sa[íi]das) (${MONEY})$`, 'i')
const ENTRY = new RegExp(`^(.+?) (${MONEY})$`)
const HAS_MONEY = new RegExp(String.raw`(?:^| )\d{1,3}(?:\.\d{3})*,\d{2}(?: |$)`)
const ONLY_MONEY = new RegExp(`^[-+]? ?(?:R\\$ ?)?${MONEY}$`)
/** Início do documento do outro lado do Pix: daqui em diante é dado sensível. */
const COUNTERPARTY_DETAILS = / [-–] (?=[•*]{3}|\d{3}\.\d{3}|\d{2}\.\d{3}\.\d{3}\/)/
const PIX_NAME = /^transfer[êe]ncia (?:recebida|enviada)(?: pelo pix)? (.+)$/i
const NOISE = [
  /^p[áa]gina \d+/i,
  /^\d+( de | ?\/ ?)\d+$/i,
  /^extrato\b/i,
  /^movimenta[çc][õo]es$/i,
  /^saldo (do dia|final|inicial)\b/i,
  // Continuação quebrada dos dados do outro lado do Pix.
  /^(ag[êe]ncia|conta)\s*:/i,
  /^[•*]{3}/,
]

/** Sinal e dicas pela descrição; `null` se o tipo de movimento é desconhecido. */
function classify(description: string): { sign: 1 | -1; hints: ParsedRowHints } | null {
  if (/^transfer[êe]ncia recebida/i.test(description)) {
    return { sign: 1, hints: { kind: 'INCOME' } }
  }
  if (/^transfer[êe]ncia enviada/i.test(description)) {
    return { sign: -1, hints: { kind: 'EXPENSE' } }
  }
  const debit = /^compra no d[ée]bito ?(.*)$/i.exec(description)
  if (debit) {
    return {
      sign: -1,
      hints: { kind: 'EXPENSE', ...(debit[1] && { merchantRaw: safeDescription(debit[1]) }) },
    }
  }
  if (/^pagamento de fatura/i.test(description)) {
    return { sign: -1, hints: { kind: 'CARD_PAYMENT' } }
  }
  if (/^pagamento de boleto/i.test(description)) return { sign: -1, hints: { kind: 'EXPENSE' } }
  if (/^valor adicionado (?:na conta )?(?:para|por) pix no cr[ée]dito/i.test(description)) {
    return { sign: 1, hints: { marker: 'PIX_CREDIT' } }
  }
  if (/^resgate de empr[ée]stimo/i.test(description)) {
    return { sign: 1, hints: { marker: 'DEBT_DISBURSEMENT' } }
  }
  if (/^estorno/i.test(description)) {
    return { sign: 1, hints: { kind: 'REFUND', categoryHint: 'Estornos' } }
  }
  return null
}

function counterparty(rest: string): ParsedRowHints['counterpartyType'] {
  if (/\/[\d•*]{4}-/.test(rest)) return 'COMPANY'
  return /[•*]{3}|\d{3}\.\d{3}\.\d{3}-/.test(rest) ? 'PERSON' : undefined
}

function parse(lines: readonly string[]): ParseResult {
  const report = createReport()
  const days: Day[] = []
  let day: Day | null = null
  /** Há um cabeçalho de dia, mesmo com data que não existe. */
  let inSection = false

  lines.forEach((raw, index) => {
    let line = normalizeLine(raw)
    const number = index + 1

    const header = DAY_HEADER.exec(line)
    if (header) {
      inSection = true
      const date = writtenDate(header[1], header[2], header[3])
      if (!date) {
        report.invalidDate(number)
        day = null
        return
      }
      day = { date, line: number, in: 0, out: 0 }
      days.push(day)
      line = header[4]
    }
    if (!inSection || line === '') return

    const total = DAY_TOTAL.exec(line)
    if (total) {
      const value = Math.abs(cents(total[2]))
      if (day && /entradas/i.test(total[1])) day.declaredIn = value
      else if (day) day.declaredOut = value
      return
    }
    if (NOISE.some((re) => re.test(line))) return

    const entry = ENTRY.exec(line)
    if (!entry) {
      // Todo lançamento termina no valor. Linha sem valor é a continuação quebrada dos dados do
      // Pix (banco, agência, conta) ou cabeçalho e rodapé de página: não é lançamento, e os
      // totais do dia conferem se algo se perdeu. Um valor sozinho na linha é suspeito.
      // O mesmo vale para um valor no meio da linha: pode ser lançamento com sobra depois do valor.
      if (ONLY_MONEY.test(line) || HAS_MONEY.test(line)) report.unparsedLine(number)
      return
    }
    const known = classify(entry[1])
    if (!known) return report.unparsedLine(number)
    if (!day) return report.invalidDate(number)

    const [, full, value] = entry
    const cut = full.search(COUNTERPARTY_DETAILS)
    const description = safeDescription(cut < 0 ? full : full.slice(0, cut))
    const hints = { ...known.hints }
    const type = cut < 0 ? undefined : counterparty(full.slice(cut))
    if (type) {
      hints.counterpartyType = type
      const name = PIX_NAME.exec(description)?.[1]
      if (type === 'COMPANY' && name) hints.merchantRaw = name
    }
    const amountCents = known.sign * Math.abs(cents(value)) || 0
    if (amountCents > 0) day.in += amountCents
    else day.out -= amountCents
    report.rows.push({
      date: day.date,
      amountCents,
      description,
      hints,
      ...(description !== full && { original: full }),
    })
  })

  for (const { date, line, declaredIn, declaredOut, ...sum } of days) {
    const wrong =
      (declaredIn !== undefined && declaredIn !== sum.in) ||
      (declaredOut !== undefined && declaredOut !== sum.out)
    if (!wrong) continue
    report.warn({
      code: 'DAY_TOTAL_MISMATCH',
      message: `Os totais do dia ${formatDay(date)} não fecham com os lançamentos.`,
      line,
    })
  }
  return report.finish('PDF_NUBANK_EXTRATO')
}

export const nubankExtratoParser: PdfStatementParser = {
  kind: 'PDF_NUBANK_EXTRATO',
  detect: (lines) =>
    signatureScore(lines, [
      [/total de entradas/i, 0.4],
      [/total de sa[íi]das/i, 0.4],
      [new RegExp(String.raw`^\d{2} ${MONTH} \d{4}\b`, 'im'), 0.2],
      [/extrato/i, 0.1],
    ]),
  parse,
}
