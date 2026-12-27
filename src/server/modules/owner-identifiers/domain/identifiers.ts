/**
 * Identificadores do dono (nome e CNPJ do MEI) que a importação usa para reconhecer
 * transferência entre contas próprias (FC2-EX-21). Sem CPF. Domínio puro.
 */
export interface OwnerIdentifiers {
  names: string[]
  /** Só dígitos. */
  cnpjs: string[]
}

export const NO_IDENTIFIERS: Readonly<OwnerIdentifiers> = Object.freeze({ names: [], cnpjs: [] })

export const hasIdentifiers = (value: OwnerIdentifiers) =>
  value.names.length > 0 || value.cnpjs.length > 0

function checkDigit(digits: string): number {
  let weight = digits.length - 7
  let sum = 0
  for (const digit of digits) {
    sum += Number(digit) * weight
    weight = weight === 2 ? 9 : weight - 1
  }
  const rest = sum % 11
  return rest < 2 ? 0 : 11 - rest
}

/** 14 dígitos, não todos iguais, com os dois dígitos verificadores certos. */
export function isValidCnpj(digits: string): boolean {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false
  const base = digits.slice(0, 12)
  const first = checkDigit(base)
  const second = checkDigit(`${base}${first}`)
  return digits.endsWith(`${first}${second}`)
}
