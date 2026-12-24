/**
 * Cobrado x previsto (FC2-EX-11). Previsto é só a recorrência (`seriesId`) `PLANNED` de data
 * futura: ainda não foi cobrada. Parcela de compra já feita também nasce `PLANNED`, mas não tem
 * série e segue no total da fatura dela. Mesma regra do limite usado (`cardUsage`).
 */
import { computeStatementTotals, type StatementTotals, type StatementTxn } from './statement-totals'

export interface SplitTxn extends StatementTxn {
  status: string
  /** Meio-dia UTC. */
  date: Date
  seriesId: string | null
}

export function isUpcomingRecurrence(
  txn: Pick<SplitTxn, 'status' | 'date' | 'seriesId'>,
  today: Date,
): boolean {
  return txn.status === 'PLANNED' && txn.seriesId !== null && txn.date > today
}

export interface StatementSplit {
  /** Totais só do que já foi cobrado: é o total e o "em aberto" que o dono vê. */
  billed: StatementTotals
  /** Previsto até o fechamento (cobranças menos créditos), centavos. */
  predicted: number
}

export function splitStatement(txns: readonly SplitTxn[], today: Date): StatementSplit {
  const billed: SplitTxn[] = []
  const upcoming: SplitTxn[] = []
  for (const txn of txns) (isUpcomingRecurrence(txn, today) ? upcoming : billed).push(txn)
  return {
    billed: computeStatementTotals(billed),
    predicted: computeStatementTotals(upcoming).net,
  }
}
