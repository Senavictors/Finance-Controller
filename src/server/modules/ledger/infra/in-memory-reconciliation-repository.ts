import type { TransactionHandle } from '../application/ports'
import type {
  NewReconciliation,
  ReconciliationPatch,
  ReconciliationRecord,
  ReconciliationRepository,
} from '../application/reconciliation-ports'
import type { InMemoryLedgerRepository } from './in-memory-ledger-repository'
import { onRollback } from './transaction-handle'

/** Conferências em memória (testes); escritas entram no rollback da unit of work. */
export class InMemoryReconciliationRepository implements ReconciliationRepository {
  readonly rows = new Map<string, ReconciliationRecord>()
  private seq = 0

  /** Com o repositório do ledger, a trava por período enxerga estas conferências. */
  constructor(ledger?: InMemoryLedgerRepository) {
    if (ledger) {
      ledger.reconciledUntil = (userId, accountId) => {
        const dates = [...this.rows.values()]
          .filter((r) => r.userId === userId && r.accountId === accountId && r.status !== 'UNDONE')
          .map((r) => r.asOfDate.getTime())
        return dates.length > 0 ? new Date(Math.max(...dates)) : null
      }
    }
  }

  async listByAccount(userId: string, accountId: string) {
    return [...this.rows.values()]
      .filter((row) => row.userId === userId && row.accountId === accountId)
      .sort((a, b) => b.asOfDate.getTime() - a.asOfDate.getTime())
      .map((row) => ({ ...row }))
  }

  async insert(row: NewReconciliation, tx?: TransactionHandle) {
    this.seq += 1
    const record: ReconciliationRecord = {
      ...row,
      id: `recon-${String(this.seq).padStart(4, '0')}`,
      createdAt: new Date('2026-10-05T12:00:00.000Z'),
    }
    this.rows.set(record.id, record)
    onRollback(tx, () => this.rows.delete(record.id))
    return { ...record }
  }

  async update(userId: string, id: string, patch: ReconciliationPatch, tx?: TransactionHandle) {
    const before = this.rows.get(id)
    if (!before || before.userId !== userId) throw new Error('conferência inexistente')
    const after = { ...before, ...patch }
    this.rows.set(id, after)
    onRollback(tx, () => this.rows.set(id, before))
    return { ...after }
  }
}
