/**
 * Regra de ajuste do valor em destaque (`AmountText size="hero"`, FC2-EX-26).
 * Estima a largura do texto em `em`; o CSS (`.fc-hero-amount`, `fc.css`) divide a largura do
 * contêiner por esse número, entre `--fc-hero-size-min` e `--fc-hero-size-max` (regra em `fc.css`).
 */

/** Avanço por caractere, em `em`, da fonte numérica em negrito (Geist/SF Pro Rounded). */
const ADVANCE: Record<string, number> = {
  R: 0.7,
  $: 0.67,
  '+': 0.58,
  '-': 0.42,
  '.': 0.24,
  ',': 0.24,
  ' ': 0.23,
  '\u00a0': 0.23,
  '•': 0.37,
}
/** Dígitos são tabulares: todos com o mesmo avanço. Vale também para o que não está na tabela. */
const DIGIT_ADVANCE = 0.64
/** Mesmo `letter-spacing` de `fc-text-hero` (globals.css). */
const TRACKING = -0.035

export function estimateAmountEm(text: string): number {
  let em = 0
  for (const char of text) em += (ADVANCE[char] ?? DIGIT_ADVANCE) + TRACKING
  return Math.round(em * 1000) / 1000
}
