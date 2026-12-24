/**
 * Reconhece, pela descrição, movimentos que não são gasto nem renda em arquivos genéricos (OFX e
 * CSV não dizem o tipo): pagamento de fatura e transferência entre contas próprias. Vale também
 * para PDF, quando o parser não marcou a linha como pagamento ou transferência. Domínio puro.
 */
import { normalizeForHash } from './import-hash'
import type { ParsedRow } from './types'

/** Depois de "FATURA" só vale o fim do texto, "cartão/crédito" ou um emissor de cartão. */
const CARD_ISSUER =
  '(?:CARTAO|CREDITO|VISA|MASTERCARD|ELO|AMEX|ITAU|ITAUCARD|NUBANK|NU|BRADESCO|SANTANDER|INTER|C6|BB|CAIXA|XP|PAN|NEON|PICPAY|MERCADO PAGO)'

/**
 * Pagamento de fatura visto da conta. "PAGTO FATURA" seguido de outro nome (conta de luz,
 * telefone, internet) é gasto de verdade e NÃO casa: depois de "FATURA" só valem emissores de
 * cartão e números (mês/ano), até o fim do texto.
 */
const CARD_PAYMENT_PATTERNS = [
  /^FATURA PAGA\b/,
  new RegExp(
    `\\b(?:PAGAMENTO|PAGTO|PGTO|PAG|PG)(?: DE| DA)? (?:FATURA|FAT)(?:(?: (?:DE |DO |DA )?${CARD_ISSUER})*(?: \\d+)*$| (?:DE |DO |DA )?(?:CARTAO|CREDITO)\\b)`,
  ),
  /\b(?:PAGAMENTO|PAGTO|PGTO) (?:DE |DO )?CARTAO(?: (?:DE )?CREDITO)?$/,
]

/** Pagamento visto da fatura do cartão: só no começo da descrição, nunca no nome de uma loja. */
const PAYMENT_ON_CARD_PATTERNS = [
  /^(?:PAGAMENTO|PAGTO|PGTO)(?:$| (?:(?:RECEBIDO|EFETUADO|OBRIGADO|FATURA|DE FATURA|DA FATURA|BOLETO|COM SALDO|POR DEB|DEBITO AUTOMATICO)\b|(?:ON LINE|ONLINE|DEB|DEBITO)$|EM \d{1,2} (?:\d{2}\b|(?:JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ))))/,
]

/** Dinheiro que só muda de bolso: mesma titularidade, aplicação e resgate de investimento. */
const OWN_TRANSFER_PATTERNS = [
  /\bMESMA TITULARIDADE\b/,
  /\bENTRE CONTAS\b/,
  /\bCONTAS? PROPRIAS?\b/,
  /^(?:APLICACAO|APLIC|RESGATE|RESG) (?:RDB|CDB|POUPANCA|AUTOMATIC[AO]|FUNDO|INVEST)/,
  /^(?:DINHEIRO )?(?:GUARDADO|RESGATADO)\b/,
]

/**
 * `CARD_PAYMENT` ou `TRANSFER` quando a descrição deixa claro; `undefined` no resto (na dúvida a
 * linha entra, e o dono corrige na revisão).
 */
export function inferNonSpendingKind(
  description: string,
  isCard: boolean,
): 'CARD_PAYMENT' | 'TRANSFER' | undefined {
  const text = normalizeForHash(description)
  const payment = isCard ? PAYMENT_ON_CARD_PATTERNS : CARD_PAYMENT_PATTERNS
  if (payment.some((pattern) => pattern.test(text))) return 'CARD_PAYMENT'
  if (!isCard && OWN_TRANSFER_PATTERNS.some((pattern) => pattern.test(text))) return 'TRANSFER'
  return undefined
}

/** Crédito que desfaz uma compra ("Estorno - Compra no débito ..."): abate o gasto, não é renda. */
export function isRefundDescription(description: string): boolean {
  return /^ESTORNO\b/.test(normalizeForHash(description))
}

/**
 * Planilha de cartão costuma listar a compra como valor positivo. Quando a maioria das linhas
 * (fora os pagamentos) é positiva, o sinal do arquivo inteiro é invertido para a convenção do
 * app: compra negativa, pagamento e estorno positivos.
 */
export function alignCardSigns(rows: readonly ParsedRow[]): {
  rows: ParsedRow[]
  inverted: boolean
} {
  let positive = 0
  let negative = 0
  for (const row of rows) {
    if (inferNonSpendingKind(row.description, true)) continue
    if (row.amountCents > 0) positive += 1
    else if (row.amountCents < 0) negative += 1
  }
  if (positive <= negative) return { rows: [...rows], inverted: false }
  return {
    rows: rows.map((row) => ({
      ...row,
      amountCents: row.amountCents === 0 ? 0 : -row.amountCents,
    })),
    inverted: true,
  }
}
