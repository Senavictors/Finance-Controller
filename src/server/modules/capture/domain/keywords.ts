/** Palavras-gatilho do quick-add, já normalizadas (sem acento, minúsculas). */

/** Forçam despesa e saem da descrição. */
export const EXPENSE_VERBS: ReadonlySet<string> = new Set(['gastei', 'paguei', 'comprei'])

/** Indicam entrada e saem da descrição (voltam se ela ficar vazia, RN-11). */
export const INCOME_VERBS: ReadonlySet<string> = new Set(['recebi', 'recebido'])

/** Indicam entrada e continuam na descrição, porque dizem de onde veio o dinheiro. */
export const INCOME_NOUNS: ReadonlySet<string> = new Set([
  'salario',
  'receita',
  'entrada',
  'reembolso',
  'rendimento',
  'freela',
])

export const REFUND_WORDS: ReadonlySet<string> = new Set(['estorno', 'estornado', 'devolucao'])

export const TRANSFER_WORDS: ReadonlySet<string> = new Set(['transf', 'transferi', 'transferencia'])

/** Só é transferência quando há duas contas, ou origem antes do separador. */
export const PIX_WORD = 'pix'

export const TRANSFER_SEPARATORS: ReadonlySet<string> = new Set(['→', '->', '=>', 'pra', 'para'])

/** Preposição antes da conta de origem (`de pj pra itau`). */
export const ORIGIN_PREPOSITIONS: ReadonlySet<string> = new Set(['de', 'do', 'da'])

/** Moeda nacional escrita solta: sai da descrição. */
export const CURRENCY_WORDS: ReadonlySet<string> = new Set(['r$', 'reais'])

/**
 * Símbolo ou sigla no começo do token, nome como palavra inteira (`europa` não é `euro`), ou
 * unidade colada no número.
 */
export const FOREIGN_CURRENCY =
  /^(?:us\$|usd|u\$s|u\$|eur|€)(?![a-z])|^(?:dolar(?:es)?|euros?)$|\d(?:usd|u\$s|u\$|eur|euros?|dolar(?:es)?|€)$/
