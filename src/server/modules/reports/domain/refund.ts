/**
 * A regra única de estorno (FC2-EX-22) e o papel que dela sai. Domínio puro, compartilhado por
 * relatórios, Flex, ledger (vínculo e rotina de pares), telas e tools.
 */
import { inferNonSpendingKind } from '@/server/modules/imports/domain/file/classify'

/** Tag que marca estornos importados e da captura: abatem o gasto da categoria. */
export const REFUND_TAG = 'estorno'
/** Forma de pagamento; junto de `estorno` numa entrada, é reembolso de outra pessoa. */
export const PIX_TAG = 'pix'

/** Tipos de gasto que aceitam estorno ou reembolso vinculado. */
export const REFUNDABLE_EXPENSE_KINDS: readonly string[] = ['EXPENSE', 'FEE', 'INTEREST']

export interface RefundRuleTxn {
  kind: string
  /** Centavos assinados. */
  amount: number
  description: string
  tags?: readonly string[]
  refundOfId?: string | null
  occurrenceKey?: string | null
  account: { type: string }
}

export type RefundRole = 'estorno' | 'reembolso'
export type RefundSituation = 'estornado' | 'estornado-em-parte'

/**
 * Crédito no cartão que é pagamento de fatura gravado fora do par `CARD_PAYMENT` (lote importado
 * como entrada ou estorno): não é renda nem abate gasto.
 */
export const isCardPaymentCredit = (
  txn: Pick<RefundRuleTxn, 'kind' | 'amount' | 'description'> & { account: { type: string } },
) =>
  (txn.kind === 'INCOME' || txn.kind === 'ADJUSTMENT') &&
  txn.account.type === 'CREDIT_CARD' &&
  txn.amount > 0 &&
  inferNonSpendingKind(txn.description, true) === 'CARD_PAYMENT'

/**
 * Estorno: ajuste com a tag, ou entrada `INCOME` positiva no cartão ou vinculada a um gasto
 * (`refundOfId`). Pagamento de fatura e transferência não entram.
 */
export const isRefund = (txn: RefundRuleTxn) =>
  !isCardPaymentCredit(txn) &&
  ((txn.kind === 'ADJUSTMENT' && (txn.tags?.includes(REFUND_TAG) ?? false)) ||
    (txn.kind === 'INCOME' &&
      txn.amount > 0 &&
      (txn.account.type === 'CREDIT_CARD' || Boolean(txn.refundOfId))))

/**
 * O que a tela e as tools chamam o lançamento. Reembolso é o estorno que entrou com as tags
 * `estorno` e `pix`: não há como saber de quem veio o Pix, então valem as tags. O desconto de
 * antecipação de parcelas abate o gasto, mas não é estorno.
 */
export function refundRole(txn: RefundRuleTxn): RefundRole | null {
  if (!isRefund(txn) || txn.occurrenceKey?.startsWith('advance:')) return null
  const tags = txn.tags ?? []
  return txn.amount > 0 && tags.includes(REFUND_TAG) && tags.includes(PIX_TAG)
    ? 'reembolso'
    : 'estorno'
}

/** Quanto do gasto voltou e quanto ficou. Só para exibir: os totais já abatem cada estorno. */
export function refundSummary(
  expenseAmount: number,
  refunds: ReadonlyArray<{ amount: number }>,
): { situation: RefundSituation; returnedCents: number; remainingCents: number } | null {
  const spent = Math.abs(expenseAmount)
  const returnedCents = refunds.reduce((sum, refund) => sum + Math.max(0, refund.amount), 0)
  if (returnedCents <= 0) return null
  return {
    situation: returnedCents >= spent ? 'estornado' : 'estornado-em-parte',
    returnedCents,
    remainingCents: Math.max(0, spent - returnedCents),
  }
}
