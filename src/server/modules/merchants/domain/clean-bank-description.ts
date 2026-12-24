/**
 * Limpeza do ruído típico de extrato e fatura (FC2-F4-03). Pura e determinística. Alimenta
 * `normalizeMerchantKey`; não a substitui. Nunca esvazia: um passo que removeria tudo é ignorado.
 */
import { BRAZILIAN_CITIES, BRAZILIAN_STATES, MERCHANT_PREFIXES } from './merchant-prefixes'

export interface StrippedParts {
  prefix?: string
  city?: string
  date?: string
  installment?: string
  domain?: string
  trailingId?: string
}

export interface CleanedDescription {
  cleaned: string
  display: string
  stripped: StrippedParts
}

const MAX_LENGTH = 60
const MONTHS = 'JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ'

const INSTALLMENT_LABEL = /(?:^|\s)PARC(?:ELA)?\.?\s*\d{1,2}\s*\/\s*\d{1,2}(?=\s|$)/
const TRAILING_FRACTION = /\s(\d{1,2})\/(\d{1,2})$/
const TRAILING_DATE = new RegExp(`\\s(?:\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|\\d{1,2}\\s?(?:${MONTHS}))$`)
const TRAILING_DOMAIN = /(?:\.COM(?:\.BR)?|\.BR)(?=\s|$)/
const TRAILING_ID = /(?:\s*#\s*\d+|\s*\*[A-Z0-9]*\d[A-Z0-9]*|\s\d{5,})$/
const STATE = new RegExp(`[\\s.](?:${BRAZILIAN_STATES.join('|')})$`)
const COUNTRY = /\s(?:BR|BRA|BRASIL)$/
const CITY = new RegExp(`[\\s.]+(?:${BRAZILIAN_CITIES.join('|')})$`)

const meaningful = (text: string) => /[A-Z0-9]/.test(text)

const tidy = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .replace(/^[\s.\-*_]+|[\s.\-*_]+$/g, '')
    .trim()

function titleCase(text: string): string {
  return text
    .toLocaleLowerCase('pt-BR')
    .replace(/(^|[\s./-])(\p{L})/gu, (_, sep: string, letter: string) => {
      return sep + letter.toLocaleUpperCase('pt-BR')
    })
}

export function cleanBankDescription(raw: string): CleanedDescription {
  const stripped: StrippedParts = {}
  let text = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/_+|-{2,}|\s-\s/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  /** Remove o que `pattern` casar, se sobrar texto; devolve se removeu. */
  const strip = (pattern: RegExp, part: keyof StrippedParts): boolean => {
    const match = pattern.exec(text)
    if (!match) return false
    const rest = tidy(text.replace(pattern, ' '))
    if (!meaningful(rest)) return false
    stripped[part] ??= match[0].trim()
    text = rest
    return true
  }

  for (const prefix of MERCHANT_PREFIXES) if (strip(prefix, 'prefix')) break
  strip(INSTALLMENT_LABEL, 'installment')

  let changed = true
  while (changed) {
    changed = false
    const fraction = TRAILING_FRACTION.exec(text)
    if (fraction) {
      const isInstallment = Number(fraction[1]) <= Number(fraction[2]) && Number(fraction[2]) >= 2
      changed = strip(TRAILING_FRACTION, isInstallment ? 'installment' : 'date')
    }
    changed = strip(TRAILING_DATE, 'date') || changed
    changed = strip(TRAILING_DOMAIN, 'domain') || changed
    changed = strip(COUNTRY, 'city') || changed
    // Uma cidade e uma UF, no máximo: "PADARIA SANTOS SANTOS SP" não pode perder o nome.
    if (!stripped.city || /^(?:BR|BRA|BRASIL)$/.test(stripped.city)) {
      const state = STATE.exec(text)
      if (state) {
        const rest = tidy(text.replace(STATE, ''))
        if (meaningful(rest)) {
          const city = CITY.exec(rest)
          const withoutCity = city ? tidy(rest.replace(CITY, '')) : ''
          text = meaningful(withoutCity) ? withoutCity : rest
          stripped.city =
            `${meaningful(withoutCity) ? city![0].trim() : ''} ${state[0].trim()}`.trim()
          changed = true
        }
      } else changed = strip(CITY, 'city') || changed
    }
    changed = strip(TRAILING_ID, 'trailingId') || changed
  }

  const cleaned = tidy(text.replace(/\*/g, ' ')).slice(0, MAX_LENGTH).trim() || raw.trim()
  return { cleaned, display: titleCase(cleaned), stripped }
}
