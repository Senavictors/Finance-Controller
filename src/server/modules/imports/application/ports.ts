import type { LedgerService } from '@/server/modules/ledger'

export type ImportAccountType =
  | 'CHECKING'
  | 'SAVINGS'
  | 'WALLET'
  | 'INVESTMENT'
  | 'CREDIT_CARD'
  | 'BUSINESS'

export interface ImportAccountRef {
  id: string
  name: string
  isArchived: boolean
}

export interface ImportCategoryRef {
  id: string
  key: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  parentId: string | null
}

export interface NewImportAccount {
  name: string
  type: ImportAccountType
  issuerKey?: string | null
  /** Só cartão de crédito (obrigatórios nesse tipo). */
  creditLimit?: number | null
  closingDay?: number | null
  dueDay?: number | null
}

export interface NewImportCategory {
  name: string
  type: 'INCOME' | 'EXPENSE'
  nature?: 'MUST' | 'NEED' | 'WANT' | null
  /** Chave ou nome da categoria pai (precisa existir ou vir antes na lista). */
  parent?: string | null
  icon?: string
  colorKey?: string
}

/** Contas pelo que a importação precisa: achar por nome e criar as que faltam. */
export interface ImportAccountsPort {
  list(userId: string): Promise<ImportAccountRef[]>
  create(userId: string, input: NewImportAccount): Promise<ImportAccountRef>
}

export interface ImportCategoriesPort {
  list(userId: string): Promise<ImportCategoryRef[]>
  create(
    userId: string,
    input: Omit<NewImportCategory, 'parent'> & { parentId: string | null },
  ): Promise<ImportCategoryRef>
}

export interface ImportBatchRecord {
  id: string
  status: 'PENDING' | 'PROCESSED' | 'FAILED' | 'UNDONE'
  newCount: number
  duplicateCount: number
}

export interface ImportBatchCounts {
  totalRows: number
  newCount: number
  duplicateCount: number
  errorCount: number
  periodStart: Date | null
  periodEnd: Date | null
  errorLog: unknown[] | null
}

export interface ImportBatchRepository {
  findByFingerprint(userId: string, fingerprint: string): Promise<ImportBatchRecord | null>
  create(
    userId: string,
    input: { fingerprint: string; label: string; totalRows: number },
  ): Promise<ImportBatchRecord>
  finish(
    userId: string,
    id: string,
    status: 'PROCESSED' | 'FAILED',
    counts: ImportBatchCounts,
  ): Promise<void>
  /** Hashes já presentes no ledger do usuário (leitura). */
  existingHashes(userId: string, hashes: readonly string[]): Promise<Set<string>>
}

export interface ImportDeps {
  ledger: Pick<LedgerService, 'createTransaction'>
  accounts: ImportAccountsPort
  categories: ImportCategoriesPort
  batches: ImportBatchRepository
}

export interface ImportContext {
  userId: string
}
