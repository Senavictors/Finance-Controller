import type { CardsDeps } from '@/server/modules/cards'
import type { LedgerService } from '@/server/modules/ledger'
import type { SeriesRepository } from '@/server/modules/recurring'

export interface MatchingDeps {
  ledger: LedgerService
  /** Contas, faturas e travas do módulo de cartões. */
  cards: CardsDeps
  /** Faturas sincronizadas do cartão. */
  listStatements: (
    userId: string,
    accountId: string,
  ) => Promise<
    Array<{ id: string; statementKey: string; closingDate: Date; dueDate: Date; open: number }>
  >
  /** Parcela de cartão/empréstimo ou conciliação ligada ao lançamento. */
  hasDependents: SeriesRepository['hasDependents']
  /** Tira o nome e o CNPJ do dono do que a conversão grava (FC2-EX-21). */
  scrub?: (text: string) => string
}
