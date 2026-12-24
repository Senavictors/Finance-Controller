/**
 * Parser de OFX (RN-11 da FC2-F4-01): SGML 1.x (sem fechamento de tags) e XML 2.x, conta e cartão.
 * Número de banco, agência e conta nunca são lidos. Domínio puro.
 */
import { decodeText } from './csv'
import {
  FileImportError,
  calendarDate,
  cleanDescription,
  parseSignedCents,
  type ImportWarning,
  type ParseResult,
  type ParsedRow,
} from './types'

function decodeOfx(bytes: Uint8Array): string {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 1024))
  const utf8 = /ENCODING\s*[:=]\s*["']?UTF-?8/i.test(head)
  const latin = /CHARSET\s*:\s*(1252|ISO-?8859-?1)|encoding\s*=\s*["'](windows-1252|iso-8859-1)/i
  return decodeText(bytes, !utf8 && latin.test(head) ? 'windows-1252' : 'utf-8')
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name.startsWith('#')) {
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return ENTITIES[name.toLowerCase()] ?? match
  })
}

/** Valor de uma tag: vai até a próxima tag (no SGML não há fechamento). */
function field(block: string, tag: string): string {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)(?=<[/!]?[A-Za-z\\[]|$)`, 'i').exec(block)
  const raw = match?.[1] ?? ''
  if (raw.trim() !== '') return decodeEntities(raw).trim()
  const cdata = new RegExp(`<${tag}>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>`, 'i').exec(block)
  return cdata?.[1]?.trim() ?? ''
}

/** No OFX não há separador de milhar: `.` ou `,` é sempre o decimal. */
function parseAmount(raw: string): number | null {
  const match = /^([+-]?)\s*(\d*)(?:[.,](\d*?)0*)?$/.exec(raw)
  if (!match) return null
  const [, sign = '', whole = '', fraction = ''] = match
  if (!/\d/.test(raw) || fraction.length > 2) return null
  return parseSignedCents(`${sign}${whole || '0'}.${fraction.padEnd(2, '0')}`, '.')
}

function parsePosted(raw: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(raw)
  return match ? calendarDate(Number(match[1]), Number(match[2]), Number(match[3])) : null
}

/** `MEMO` e `NAME` juntos quando dizem coisas diferentes, sem repetir texto. */
function describe(name: string, memo: string): string {
  const a = cleanDescription(name)
  const b = cleanDescription(memo)
  if (a === '' || b.toLowerCase().includes(a.toLowerCase())) return b || a
  if (b === '' || a.toLowerCase().includes(b.toLowerCase())) return a
  return cleanDescription(`${a} ${b}`)
}

export function parseOfx(bytes: Uint8Array): ParseResult {
  if (bytes.length === 0) throw new FileImportError('FILE_EMPTY', 'O arquivo está vazio.')
  const text = decodeOfx(bytes)
  if (!/<OFX>/i.test(text)) {
    throw new FileImportError('FORMAT_NOT_RECOGNIZED', 'O arquivo não é um OFX.')
  }

  const rows: ParsedRow[] = []
  const warnings: ImportWarning[] = []
  let failed = 0
  const blocks = text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi)

  let index = 0
  for (const match of blocks) {
    index += 1
    const block = match[1]!
    const date = parsePosted(field(block, 'DTPOSTED'))
    const amount = parseAmount(field(block, 'TRNAMT'))
    if (!date || amount === null) {
      failed += 1
      warnings.push({
        code: 'ROW_ERROR',
        message: `Lançamento ${index} do arquivo com data ou valor inválido; ficou de fora.`,
        line: index,
      })
      continue
    }
    const externalId = field(block, 'FITID')
    rows.push({
      date,
      amountCents: amount || 0,
      description: describe(field(block, 'NAME'), field(block, 'MEMO')) || 'Sem descrição',
      ...(externalId ? { externalId } : {}),
    })
  }

  if (/<LEDGERBAL>/i.test(text)) {
    warnings.push({
      code: 'LEDGER_BALANCE',
      message: 'O arquivo informa um saldo de conferência; ele não vira lançamento.',
    })
  }
  if (rows.length === 0) {
    warnings.push({ code: 'NO_ROWS', message: 'Nenhum lançamento foi lido do arquivo.' })
  }
  return { kind: 'OFX', rows, warnings, unparsedLines: failed }
}
