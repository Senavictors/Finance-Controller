/**
 * Limite usado do cartão (FC2-EX-08, FC2-EX-09): a dívida em aberto, e não o saldo da conta.
 * Calculado só a partir dos lançamentos do cartão: faturas não pagas (incluindo as parcelas
 * futuras) e compras ainda sem fatura. Ficam fora o `ADJUSTMENT` sem fatura (acerto de saldo e
 * estorno antigo, nos dois sinais; a exceção é a dívida inicial marcada) e a assinatura prevista
 * de data futura. O estorno abate só pela fatura em que entrou (FC2-EX-16).
 */
import { OPENING_DEBT_TAG, type AccountPosition } from '@/server/modules/ledger'
import { isCardPaymentCredit } from '@/server/modules/reports/domain/shared'
import { isUpcomingRecurrence, type SplitTxn } from './statement-split'
import { computeStatementTotals } from './statement-totals'

export interface CardUsage {
  used: number
  available: number
  excess: number
}

export interface CardUsageTxn extends SplitTxn {
  statementId: string | null
  tags: readonly string[]
  description: string
}

/**
 * Sem fatura: pagamento (mesmo gravado como crédito), transferência, acerto de saldo e estorno
 * não são dívida nem crédito.
 */
function countsUnbilled(txn: CardUsageTxn): boolean {
  if (txn.kind === 'CARD_PAYMENT' || txn.kind === 'TRANSFER') return false
  // Todo lançamento daqui é da conta do cartão.
  if (isCardPaymentCredit({ ...txn, account: { type: 'CREDIT_CARD' } })) return false
  if (txn.kind !== 'ADJUSTMENT') return true
  return txn.tags.includes(OPENING_DEBT_TAG)
}

export function cardUsage(input: {
  limit: number
  /** Dia de calendário de hoje (meio-dia UTC). */
  today: Date
  /** Todos os lançamentos da conta do cartão, com e sem fatura. */
  transactions: readonly CardUsageTxn[]
}): CardUsage {
  const unbilled: CardUsageTxn[] = []
  const statements = new Map<string, CardUsageTxn[]>()
  for (const txn of input.transactions) {
    if (isUpcomingRecurrence(txn, input.today)) continue
    if (txn.statementId === null) {
      if (countsUnbilled(txn)) unbilled.push(txn)
      continue
    }
    const items = statements.get(txn.statementId)
    if (items) items.push(txn)
    else statements.set(txn.statementId, [txn])
  }

  let open = 0
  let credits = 0
  for (const items of statements.values()) {
    const totals = computeStatementTotals(items)
    open += totals.open
    // Fatura com mais estornos que cobranças abate as outras; pagamento a mais não abate.
    credits += Math.max(0, -totals.net)
  }

  const debt = Math.max(0, open - credits + computeStatementTotals(unbilled).net)
  const limit = Math.max(0, input.limit)
  // `used` é a dívida real, mesmo acima do limite; o que passou vem também em `excess`.
  return { used: debt, available: Math.max(0, limit - debt), excess: Math.max(0, debt - limit) }
}

/**
 * Posição do ledger com o uso do limite e o aviso `CREDIT_LIMIT_EXCEEDED` refeitos por
 * `cardUsage`: o ledger os deriva do saldo da conta, que não é o limite ocupado.
 */
export function withCardUsage(position: AccountPosition, usage: CardUsage): AccountPosition {
  const warnings = position.warnings.filter((w) => w.code !== 'CREDIT_LIMIT_EXCEEDED')
  if (usage.excess > 0) {
    warnings.push({ code: 'CREDIT_LIMIT_EXCEEDED', accountId: position.accountId })
  }
  return { ...position, usage: { ...position.usage, ...usage }, warnings }
}
