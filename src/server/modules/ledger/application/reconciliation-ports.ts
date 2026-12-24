import type { LedgerDeps, TransactionHandle } from './ports'

export type ReconciliationStatus = 'MATCHED' | 'ADJUSTED' | 'UNDONE'

/** Linha de `reconciliations`. */
export interface ReconciliationRecord {
  id: string
  userId: string
  accountId: string
  /** Meio-dia UTC. */
  asOfDate: Date
  /** Saldo informado pelo banco, assinado. */
  bankBalance: number
  /** Saldo do ledger na data antes do ajuste. */
  ledgerBalance: number
  difference: number
  status: ReconciliationStatus
  adjustmentTransactionId: string | null
  note: string | null
  /** Lançamentos que esta conferência travou (para desfazer). */
  reconciledIds: string[]
  reconciledCount: number
  createdAt: Date
}

export type NewReconciliation = Omit<ReconciliationRecord, 'id' | 'createdAt'>

export type ReconciliationPatch = Partial<
  Pick<
    ReconciliationRecord,
    | 'bankBalance'
    | 'ledgerBalance'
    | 'difference'
    | 'status'
    | 'adjustmentTransactionId'
    | 'note'
    | 'reconciledIds'
    | 'reconciledCount'
  >
>

/**
 * Persistência das conferências. `tx` é o handle da unit of work do ledger: com ele a escrita
 * entra na MESMA transação do ajuste (ADR-019). Toda consulta filtra por `userId`.
 */
export interface ReconciliationRepository {
  /** Da conta, pela data mais recente primeiro. */
  listByAccount(
    userId: string,
    accountId: string,
    tx?: TransactionHandle,
  ): Promise<ReconciliationRecord[]>
  insert(row: NewReconciliation, tx?: TransactionHandle): Promise<ReconciliationRecord>
  update(
    userId: string,
    id: string,
    patch: ReconciliationPatch,
    tx?: TransactionHandle,
  ): Promise<ReconciliationRecord>
}

export interface ReconciliationDeps extends LedgerDeps {
  reconciliations: ReconciliationRepository
}
