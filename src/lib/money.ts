export function formatCentsToInput(cents: number | null | undefined): string {
  if (cents == null) return ''
  const value = Math.max(0, Math.round(cents)) / 100
  return value.toFixed(2)
}

/** Centavos (>= 0) como o campo mostra: `1.234.567,89`. */
export function formatCentsToBrlInput(cents: number): string {
  return (Math.max(0, Math.round(cents)) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** Centavos (>= 0) como o campo mostra durante a edição, sem ponto de milhar: `1234567,89`. */
export function formatCentsToEditInput(cents: number): string {
  return (Math.max(0, Math.round(cents)) / 100).toFixed(2).replace('.', ',')
}

/** Milhar bem formado: grupo inicial sem zero à esquerda e os demais com 3 dígitos. */
const GROUPED = /^[1-9]\d{0,2}(\.\d{3})+$/
/** Sem vírgula, o ponto é decimal: até 2 casas. */
const DOT_DECIMAL = /^(\d+\.\d{0,2}|\.\d{1,2})$/

/** Inteiro em reais, com ou sem pontos de milhar. */
const isInteger = (text: string) => /^\d+$/.test(text) || GROUPED.test(text)

/**
 * Valor digitado em pt-BR para centavos; `null` quando vazio ou ilegível. Com vírgula, o ponto é
 * milhar. Sem vírgula, um único ponto com até 2 casas é decimal (teclado que só oferece ponto).
 * Nada é arredondado nem adivinhado: mais de 2 casas ou milhar malformado é ilegível.
 */
export function parseBrlToCents(input: string): number | null {
  const text = input.replace(/R\$|\s/g, '')
  let normalized: string
  if (text.includes(',')) {
    const [integer, decimals, ...rest] = text.split(',')
    if (rest.length > 0 || !/^\d{0,2}$/.test(decimals)) return null
    if (integer === '' ? decimals === '' : !isInteger(integer)) return null
    normalized = `${integer.replace(/\./g, '')}.${decimals}`
  } else if (DOT_DECIMAL.test(text)) {
    normalized = text
  } else if (isInteger(text)) {
    normalized = text.replace(/\./g, '')
  } else {
    return null
  }
  const cents = Math.round(Number(normalized) * 100)
  return Number.isFinite(cents) ? cents : null
}

/**
 * Texto que o campo de valor aceita enquanto a pessoa digita ou cola: só dígitos, ponto e
 * vírgula (prefixo `R$` e espaços saem). `null` quando há qualquer outro caractere: o campo
 * mantém o que já tinha, em vez de montar um número com o que sobrar (`3x 100` não vira 3.100).
 */
export function acceptMoneyTyping(raw: string): string | null {
  const text = raw.replace(/R\$|\s/g, '')
  return /^[\d.,]*$/.test(text) ? text : null
}

/** Mensagem de teto para erro de validação. */
export function maxValueMessage(maxCents: number): string {
  return `Valor máximo: R$ ${formatCentsToBrlInput(maxCents)}`
}
