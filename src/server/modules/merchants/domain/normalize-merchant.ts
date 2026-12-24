/**
 * Chave e nome de exibição do merchant (RN-01). A limpeza de prefixos de banco/gateway e as
 * grafias de marca vêm de `merchantName` (módulo `reports`); aqui entram só os extras da
 * captura: meio de pagamento solto, domínio, pontuação, dígitos de filial, stopwords e o corte
 * em 2 palavras significativas. Puro. Chave vazia significa "sem merchant".
 */

import { merchantName } from '@/server/modules/reports'

const PAYMENT_WORDS: ReadonlySet<string> = new Set([
  'pix',
  'compra',
  'pgto',
  'debito',
  'credito',
  'pag',
])
/** "compra no débito": a preposição só cai junto de um meio de pagamento inicial. */
const PAYMENT_LINKS: ReadonlySet<string> = new Set(['no', 'na'])
const STOPWORDS: ReadonlySet<string> = new Set(['de', 'da', 'do', 'dos', 'das', 'e'])
const BRANCH_NUMBER = /^\d+h?$/
const DOMAIN_SUFFIX = /(?:\.(?:com|net|org)(?:\.br)?|\.br)(?![\p{L}\p{N}])/giu
const LEADING_PAYMENT =
  /^\s*(?:pix|compra|pgto|d[eé]bito|cr[eé]dito|pag)(?![\p{L}\p{N}])(?:\s+n[oa](?![\p{L}\p{N}]))?[\s:*-]*/iu
const SIGNIFICANT_WORDS = 2

function fold(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
}

/** Palavras que identificam o estabelecimento, com a grafia original. */
function identifyingWords(text: string): string[] {
  const words = text
    .replace(/^\s*www\./i, '')
    .replace(DOMAIN_SUFFIX, ' ')
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

  let start = 0
  while (start < words.length && PAYMENT_WORDS.has(fold(words[start]!))) {
    start += 1
    if (start < words.length && PAYMENT_LINKS.has(fold(words[start]!))) start += 1
  }
  const rest = words.slice(start)
  // Número no fim é filial/loja; sozinho é o próprio nome ("99").
  while (rest.length > 1 && BRANCH_NUMBER.test(rest[rest.length - 1]!)) rest.pop()
  return rest
}

function merchantWords(raw: string): string[] {
  let text = raw.normalize('NFC')
  let words = identifyingWords(merchantName(text))
  // "Compra - Padaria": `merchantName` corta no " - " e sobra só o meio de pagamento.
  while (words.length === 0 && LEADING_PAYMENT.test(text)) {
    text = text.replace(LEADING_PAYMENT, '')
    words = identifyingWords(merchantName(text))
  }

  const kept: string[] = []
  let significant = 0
  for (const word of words) {
    const isStopword = STOPWORDS.has(fold(word))
    kept.push(word)
    if (!isStopword) significant += 1
    if (significant === SIGNIFICANT_WORDS) break
  }
  return significant > 0 ? kept : []
}

export function normalizeMerchantKey(raw: string): string {
  return [
    ...new Set(
      merchantWords(raw)
        .map(fold)
        .filter((word) => !STOPWORDS.has(word)),
    ),
  ].join(' ')
}

export function merchantDisplayName(raw: string): string {
  const name = merchantWords(raw).join(' ')
  // Só capitaliza texto todo em minúsculas: "iFood" e "PADARIA" ficam como vieram.
  if (name !== name.toLocaleLowerCase('pt-BR')) return name
  return name.charAt(0).toLocaleUpperCase('pt-BR') + name.slice(1)
}
