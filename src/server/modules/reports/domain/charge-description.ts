/** Reconhece encargos pela descrição do lançamento (FC2-EX-08). Domínio puro. */

export type ChargeKind = 'interest' | 'iof' | 'fees' | 'penalties'

/** Ordem de precedência: "IOF sobre juros" é IOF; "juros de mora" é juros. */
const PATTERNS: ReadonlyArray<[ChargeKind, RegExp]> = [
  ['iof', /\biof\b/],
  ['interest', /\b(juros|encargos?|saldo devedor)\b/],
  ['penalties', /\bmultas?\b/],
  ['interest', /\bmora\b/],
  ['fees', /\b(tarifas?|anuidade)\b/],
]

export function classifyCharge(description: string): ChargeKind | null {
  const text = description
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null
}
