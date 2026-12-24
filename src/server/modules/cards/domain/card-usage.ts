/**
 * Limite usado do cartão (FC2-EX-08): a dívida em aberto, e não o saldo da conta. O saldo soma
 * pagamentos sem as compras correspondentes (histórico importado pela metade) e zerava o "usado"
 * com faturas em aberto.
 */
import { computeStatementTotals, type StatementTxn } from './statement-totals'

export interface CardUsage {
  used: number
  available: number
  excess: number
}

export function cardUsage(input: {
  limit: number
  /** Cache das faturas do cartão (todas, inclusive futuras). */
  statements: ReadonlyArray<{ total: number; paid: number }>
  /** Lançamentos do cartão ainda sem fatura; pagamentos e transferências não contam. */
  unbilled: readonly StatementTxn[]
}): CardUsage {
  const open = input.statements.reduce((sum, s) => sum + Math.max(0, s.total - s.paid), 0)
  // Fatura com mais estornos que cobranças abate as outras; pagamento a mais não abate.
  const credits = input.statements.reduce((sum, s) => sum + Math.max(0, -s.total), 0)
  const pending = computeStatementTotals(
    input.unbilled.filter((t) => t.kind !== 'CARD_PAYMENT' && t.kind !== 'TRANSFER'),
  ).net
  const debt = Math.max(0, open - credits + pending)
  const limit = Math.max(0, input.limit)
  const used = Math.min(debt, limit)
  return { used, available: limit - used, excess: Math.max(0, debt - limit) }
}
