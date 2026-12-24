import { onRollback, type TransactionHandle } from '@/server/modules/ledger'
import type {
  NewSeries,
  SeriesAccountRef,
  SeriesPatch,
  SeriesRecord,
  SeriesRepository,
} from '../application/ports'

/** Repositório em memória (testes); participa do rollback da unit of work do ledger. */
export class InMemorySeriesRepository implements SeriesRepository {
  readonly series = new Map<string, SeriesRecord>()
  readonly accounts = new Map<string, SeriesAccountRef & { userId: string }>()
  /** Ids de categoria/merchant/empréstimo tratados como inexistentes. */
  readonly missingRefs = new Set<string>()
  /** Lançamentos referenciados por parcelas/conciliação. */
  readonly dependents = new Set<string>()

  constructor(private readonly now: () => Date = () => new Date('2026-10-05T12:00:00.000Z')) {}

  async findAccount(userId: string, accountId: string): Promise<SeriesAccountRef | null> {
    const account = this.accounts.get(accountId)
    return account && account.userId === userId ? { ...account } : null
  }

  async refsExist(
    _userId: string,
    refs: { categoryId?: string | null; merchantId?: string | null; loanId?: string | null },
  ): Promise<boolean> {
    return Object.values(refs).every((id) => !id || !this.missingRefs.has(id))
  }

  async listSeries(userId: string, opts: { activeOnly?: boolean } = {}): Promise<SeriesRecord[]> {
    return [...this.series.values()]
      .filter((s) => s.userId === userId && (!opts.activeOnly || s.isActive))
      .map((s) => ({ ...s }))
  }

  async findSeries(userId: string, id: string): Promise<SeriesRecord | null> {
    const series = this.series.get(id)
    return series && series.userId === userId ? { ...series } : null
  }

  async findSeriesByIds(userId: string, ids: readonly string[]): Promise<SeriesRecord[]> {
    return (await this.listSeries(userId)).filter((s) => ids.includes(s.id))
  }

  async lockSeries(userId: string, id: string): Promise<SeriesRecord | null> {
    return this.findSeries(userId, id)
  }

  async insertSeries(series: NewSeries, tx: TransactionHandle): Promise<SeriesRecord> {
    const record = { ...series, createdAt: this.now(), updatedAt: this.now() }
    this.series.set(series.id, record)
    onRollback(tx, () => this.series.delete(series.id))
    return { ...record }
  }

  async updateSeries(
    userId: string,
    id: string,
    patch: SeriesPatch,
    tx: TransactionHandle,
  ): Promise<SeriesRecord> {
    const before = this.series.get(id)
    if (!before || before.userId !== userId) throw new Error('série inexistente')
    const after = { ...before, ...patch, updatedAt: this.now() }
    this.series.set(id, after)
    onRollback(tx, () => this.series.set(id, before))
    return { ...after }
  }

  async listUserIdsWithActiveSeries(): Promise<string[]> {
    return [...new Set([...this.series.values()].filter((s) => s.isActive).map((s) => s.userId))]
  }

  async hasDependents(transactionIds: readonly string[]): Promise<boolean> {
    return transactionIds.some((id) => this.dependents.has(id))
  }
}
