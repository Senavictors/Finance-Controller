/** Leitura de valores pt-BR (RN-01 a RN-04). Só converte depois de validar o formato. */
import { foldText, tokenize, type Token } from './normalize'

/** Teto de uma coluna `Int` do banco, em centavos. */
export const MAX_AMOUNT_CENTS = 2_147_483_647

export type AmountResult = { cents: number } | { error: 'AMBIGUOUS' | 'ZERO' }

export type AmountMatch = {
  /** Primeiro índice de token consumido. */
  from: number
  /** Último índice de token consumido (inclusivo). */
  to: number
  result: AmountResult
  /** Prefixo `+`: indica entrada. */
  plus: boolean
}

// Moeda estrangeira colada também é lida, para sair da descrição; o parser anula o valor.
const AMOUNT_SHAPE =
  /^([+-])?(?:r\$|us\$|usd|u\$s|u\$|eur|€)?([+-])?(\d[\d.,]*?)(?:reais|usd|u\$s|u\$|eur|euros?|dolar(?:es)?|€)?$/

const WITH_COMMA = /^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/
const THOUSANDS = /^[1-9]\d{0,2}(?:\.\d{3})+$/
const PLAIN_OR_DOT_DECIMAL = /^\d+(?:\.\d{1,2})?$/

function parseNumber(body: string): AmountResult {
  let canonical: string
  if (WITH_COMMA.test(body)) canonical = body.replace(/\./g, '').replace(',', '.')
  else if (THOUSANDS.test(body)) canonical = body.replace(/\./g, '')
  else if (PLAIN_OR_DOT_DECIMAL.test(body)) canonical = body
  else return { error: 'AMBIGUOUS' }

  const cents = Math.round(Number(canonical) * 100)
  if (cents === 0) return { error: 'ZERO' }
  if (cents > MAX_AMOUNT_CENTS) return { error: 'AMBIGUOUS' }
  return { cents }
}

function parseShape(token: string): { result: AmountResult; plus: boolean } | null {
  const match = AMOUNT_SHAPE.exec(token)
  if (!match) return null
  const [, outerSign, innerSign, body] = match
  const sign = outerSign ?? innerSign
  if (sign === '-') return { result: { error: 'ZERO' }, plus: false }
  return { result: parseNumber(body), plus: sign === '+' }
}

/** Valor de um token isolado; texto que não é número é `AMBIGUOUS`. */
export function parseAmountToken(token: string): AmountResult {
  return parseShape(foldText(token))?.result ?? { error: 'AMBIGUOUS' }
}

/**
 * Valor que começa no token `index`, incluindo `R$`/`+` soltos antes e `reais` depois.
 * `free` diz se um token ainda não foi consumido por outra regra.
 */
export function matchAmountAt(
  tokens: Token[],
  index: number,
  free: (i: number) => boolean,
): AmountMatch | null {
  let at = index
  let plus = false
  while (at < tokens.length && free(at) && ['r$', '+'].includes(tokens[at].core)) {
    plus ||= tokens[at].core === '+'
    at++
  }
  if (at >= tokens.length || !free(at)) return null
  const shape = parseShape(tokens[at].core)
  if (!shape) return null
  const next = at + 1
  const to = next < tokens.length && free(next) && tokens[next].core === 'reais' ? next : at
  return { from: index, to, result: shape.result, plus: plus || shape.plus }
}

/** Todos os valores de um texto, na ordem. */
export function findAmountCandidates(text: string): AmountMatch[] {
  const tokens = tokenize(text)
  const found: AmountMatch[] = []
  for (let i = 0; i < tokens.length; i++) {
    const match = matchAmountAt(tokens, i, () => true)
    if (!match) continue
    found.push(match)
    i = match.to
  }
  return found
}
