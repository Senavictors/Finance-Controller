export function parseMoneyToCents(input: string | null | undefined): number {
  if (input == null) return 0
  const trimmed = String(input).trim()
  if (trimmed === '') return 0

  const normalized = trimmed.replace(/\s/g, '').replace(',', '.')
  const parsed = Number.parseFloat(normalized)
  if (!Number.isFinite(parsed)) return 0

  const positive = Math.max(0, parsed)
  return Math.round(positive * 100)
}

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

/**
 * Valor digitado em pt-BR para centavos; `null` quando vazio ou ilegível. Com vírgula, o ponto é
 * milhar. Sem vírgula, um único ponto com até 2 casas é decimal (teclado que só oferece ponto).
 */
export function parseBrlToCents(input: string): number | null {
  const text = input.replace(/R\$|\s/g, '')
  let normalized: string
  if (text.includes(',')) {
    if (!/^(\d[\d.]*,\d*|,\d+)$/.test(text)) return null
    normalized = text.replace(/\./g, '').replace(',', '.')
  } else if (/^\d+\.\d{0,2}$|^\.\d{1,2}$/.test(text)) {
    normalized = text
  } else {
    if (!/^\d[\d.]*$/.test(text)) return null
    normalized = text.replace(/\./g, '')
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
