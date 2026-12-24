/**
 * Limite usado do cartão (FC2-EX-08, FC2-EX-09): a dívida em aberto, e não o saldo da conta.
 * Calculado só a partir dos lançamentos do cartão: faturas não pagas (incluindo as parcelas
 * futuras) e compras ainda sem fatura. Ficam fora o acerto de saldo (`ADJUSTMENT` sem fatura e
 * sem a tag de estorno, nos dois sinais) e a assinatura prevista de data futura.
 */
import { REFUND_TAG } from '@/server/modules/imports/domain/entries'
import { computeStatementTotals, type StatementTxn } from './statement-totals'

export interface CardUsage {
  used: number
  available: number
  excess: number
}

export interface CardUsageTxn extends StatementTxn {
  statementId: string | null
  status: string
  /** Meio-dia UTC. */
  date: Date
  seriesId: string | null
  tags: readonly string[]
}

/** Previsto de recorrência que ainda não aconteceu: não ocupa limite. */
function isUpcomingRecurrence(txn: CardUsageTxn, today: Date): boolean {
  return txn.status === 'PLANNED' && txn.seriesId !== null && txn.date > today
}

/** Sem fatura: pagamento, transferência e acerto de saldo não são dívida nem crédito. */
function countsUnbilled(txn: CardUsageTxn): boolean {
  if (txn.kind === 'CARD_PAYMENT' || txn.kind === 'TRANSFER') return false
  return txn.kind !== 'ADJUSTMENT' || txn.tags.includes(REFUND_TAG)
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
  const used = Math.min(debt, limit)
  return { used, available: limit - used, excess: Math.max(0, debt - limit) }
}
