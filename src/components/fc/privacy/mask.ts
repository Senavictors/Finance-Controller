/** Máscara do modo privacidade: só exibição, nunca altera dados (FC2-F6-02, RN-03). */
export const HIDDEN_LABEL = 'valor oculto'
export const HIDDEN_MONEY = 'R$\u00a0••••'
export const HIDDEN_PERCENT = '••%'

const MONEY = /(?:[-−+]\s?)?R\$\s*(?:[-−]\s?)?\d[\d.]*(?:,\d+)?(?:\s?(?:mil|mi)\b)?/g
/** Número no formato monetário sem `R$` (`1.234,56`); datas, parcelas e horários não casam. */
const BARE_MONEY =
  /(?<![\d.,/])(?:[-−+]\s?)?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}(?![\d/]|[.,]\d|\s?%)/g
const PERCENT = /\d+(?:[.,]\d+)?\s?%/g

/** Troca valores em reais e percentuais de um texto pelas máscaras. */
export function maskText(
  text: string,
  money = HIDDEN_MONEY,
  percent = HIDDEN_PERCENT,
  bare = '••••',
): string {
  return text.replace(MONEY, money).replace(BARE_MONEY, bare).replace(PERCENT, percent)
}

/** Versão para atributos e leitores de tela (`title`, `aria-label`). */
export const speakMasked = (text: string) =>
  maskText(text, HIDDEN_LABEL, HIDDEN_LABEL, HIDDEN_LABEL)
