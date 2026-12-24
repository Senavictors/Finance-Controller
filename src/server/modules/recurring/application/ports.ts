import type { LedgerService, TransactionHandle } from '@/server/modules/ledger'
import type { SeriesKind } from '../domain/series'

/** `RecurringSeries` como o módulo a enxerga (independente do Prisma). Datas ao meio-dia UTC. */
export interface SeriesRecord {
  id: string
  userId: string
  kind: SeriesKind
  name: string
  accountId: string
  toAccountId: string | null
  categoryId: string | null
  merchantId: string | null
  /** Centavos, assinado. */
  amount: number
  amountTolerancePct: number
  dayTolerance: number
  rrule: string
  dtstart: Date
  until: Date | null
  autoConfirm: boolean
  isActive: boolean
  materializedUntil: Date | null
  incomeRuleId: string | null
  loanId: string | null
  createdAt: Date
  updatedAt: Date
}

export type NewSeries = Omit<SeriesRecord, 'createdAt' | 'updatedAt'>
export type SeriesPatch = Partial<
  Omit<NewSeries, 'id' | 'userId' | 'kind' | 'incomeRuleId' | 'loanId'>
>

export interface SeriesAccountRef {
  id: string
  type: string
  isArchived: boolean
}

/**
 * Persistência do módulo: só escreve em `recurring_series`. Lançamentos são do ledger. Toda
 * operação é escopada por `userId` (exceto a lista de usuários do job).
 */
export interface SeriesRepository {
  findAccount(userId: string, accountId: string): Promise<SeriesAccountRef | null>
  /** `false` para cada referência informada que não é do usuário. */
  refsExist(
    userId: string,
    refs: { categoryId?: string | null; merchantId?: string | null; loanId?: string | null },
  ): Promise<boolean>
  listSeries(userId: string, opts?: { activeOnly?: boolean }): Promise<SeriesRecord[]>
  findSeries(userId: string, id: string): Promise<SeriesRecord | null>
  findSeriesByIds(
    userId: string,
    ids: readonly string[],
    tx?: TransactionHandle,
  ): Promise<SeriesRecord[]>
  /** `SELECT ... FOR UPDATE`: serializa materialização, edição e desativação da série. */
  lockSeries(userId: string, id: string, tx: TransactionHandle): Promise<SeriesRecord | null>
  insertSeries(series: NewSeries, tx: TransactionHandle): Promise<SeriesRecord>
  updateSeries(
    userId: string,
    id: string,
    patch: SeriesPatch,
    tx: TransactionHandle,
  ): Promise<SeriesRecord>
  listUserIdsWithActiveSeries(): Promise<string[]>
  /**
   * `true` se algum dos lançamentos é referenciado por parcela de cartão, parcela de empréstimo
   * ou conciliação: nesse caso o matching não pode apagá-lo/recriá-lo.
   */
  hasDependents(transactionIds: readonly string[], tx: TransactionHandle): Promise<boolean>
}

export interface RecurringDeps {
  repo: SeriesRepository
  ledger: LedgerService
  clock: () => Date
  /** Gerado fora da `fn` da unit of work (retry reproduz os mesmos ids). */
  newId: () => string
}
