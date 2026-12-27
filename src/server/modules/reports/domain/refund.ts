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
  /** Partes gravadas em `refund_allocations` (reembolso dividido). */
  allocations?: readonly RefundPart[]
  occurrenceKey?: string | null
  account: { type: string }
}

/** Quanto de um estorno ou reembolso está ligado a um gasto. */
export interface RefundPart {
  expenseId: string
  /** Centavos. */
  amountCents: number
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

/** De quem veio o reembolso por Pix, pelo começo do texto do banco. */
export type PixOrigin = 'empresa' | 'pessoa' | 'indefinido'

const PIX_ORIGINS: ReadonlyArray<[string, PixOrigin]> = [
  ['reembolso recebido pelo pix', 'empresa'],
  ['transferencia recebida pelo pix', 'pessoa'],
]

const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Vale a descrição ORIGINAL do banco; sem ela, a atual. Só o começo do texto decide: nunca o
 * nome de quem mandou.
 */
export function pixOrigin(txn: { rawDescription?: string | null; description: string }): PixOrigin {
  const text = plain(txn.rawDescription?.trim() ? txn.rawDescription : txn.description)
  return PIX_ORIGINS.find(([start]) => text.startsWith(start))?.[1] ?? 'indefinido'
}

export const hasRefundLink = (txn: Pick<RefundRuleTxn, 'refundOfId' | 'allocations'>) =>
  Boolean(txn.refundOfId) || (txn.allocations?.length ?? 0) > 0

/**
 * A ÚNICA leitura das partes de um estorno ou reembolso: as linhas de `refund_allocations`; sem
 * elas, o `refundOfId` vira uma parte com o valor inteiro (limitado ao gasto, quando informado);
 * sem os dois, nenhuma. Ninguém lê um dos dois por conta própria para abater.
 */
export function refundParts(
  refund: Pick<RefundRuleTxn, 'amount' | 'refundOfId' | 'allocations'>,
  expenseAmount?: number,
): RefundPart[] {
  if (refund.allocations?.length) {
    return refund.allocations.map(({ expenseId, amountCents }) => ({ expenseId, amountCents }))
  }
  if (!refund.refundOfId) return []
  const amountCents =
    expenseAmount === undefined ? refund.amount : Math.min(refund.amount, Math.abs(expenseAmount))
  return amountCents === 0 ? [] : [{ expenseId: refund.refundOfId, amountCents }]
}

export const linkedCents = (parts: ReadonlyArray<{ amountCents: number }>) =>
  parts.reduce((sum, part) => sum + part.amountCents, 0)

/** Quanto do reembolso ainda não está ligado a gasto nenhum. */
export const missingCents = (amount: number, parts: ReadonlyArray<{ amountCents: number }>) =>
  Math.max(0, amount - linkedCents(parts))

/** As partes mais a sobra (`expenseId` nulo), somando o valor do lançamento. */
export function splitRefund(
  amount: number,
  parts: readonly RefundPart[],
): Array<{ expenseId: string | null; amountCents: number }> {
  if (parts.length === 0) return [{ expenseId: null, amountCents: amount }]
  const rest = amount - linkedCents(parts)
  return rest > 0 ? [...parts, { expenseId: null, amountCents: rest }] : [...parts]
}

/**
 * Devolução pelo que o próprio lançamento diz, em qualquer conta: entrada com vínculo (enquanto
 * ele existir, mesmo sem tags), ajuste com a tag `estorno` ou entrada com `estorno` e `pix`.
 */
export function isDeclaredRefund(txn: RefundRuleTxn): boolean {
  const entry = txn.kind === 'INCOME' || txn.kind === 'ADJUSTMENT'
  if (entry && txn.amount > 0 && hasRefundLink(txn)) return true
  if (isCardPaymentCredit(txn)) return false
  const tags = txn.tags ?? []
  if (!tags.includes(REFUND_TAG)) return false
  return txn.kind === 'ADJUSTMENT' || (entry && txn.amount > 0 && tags.includes(PIX_TAG))
}

/**
 * Estorno ou reembolso: o declarado (acima) ou a entrada `INCOME` no cartão. Pagamento de fatura
 * sem vínculo e transferência não entram.
 */
export const isRefund = (txn: RefundRuleTxn) =>
  isDeclaredRefund(txn) ||
  (txn.kind === 'INCOME' &&
    txn.amount > 0 &&
    txn.account.type === 'CREDIT_CARD' &&
    !isCardPaymentCredit(txn))

/**
 * O ÚNICO critério de categoria do abatimento: a parte ligada abate na categoria (e natureza) do
 * gasto dela; a sobra e a devolução sem vínculo, na categoria própria do lançamento.
 */
export const abatementCategory = <T>(
  linked: boolean,
  expenseCategory: T | null | undefined,
  ownCategory: T | null | undefined,
): T | null => (linked ? (expenseCategory ?? null) : (ownCategory ?? null))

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
