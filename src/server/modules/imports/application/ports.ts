import type { LedgerService } from '@/server/modules/ledger'
import type { MatchIncomingResult } from '@/server/modules/recurring'
import type { RulesService } from '@/server/modules/rules'

import type { ImportFileKind, ParseResult, PdfImportKind } from '../domain/file/types'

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
  /** Tipo da conta; a importação de arquivo usa para separar fatura de extrato. */
  type?: ImportAccountType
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

/** Origem do lote quando ele veio de um arquivo (sem isso, é o lote normalizado da ADR-033). */
export interface ImportBatchOrigin {
  kind: ImportFileKind
  accountId: string
  /** Rótulo genérico ("Extrato OFX"); nunca o nome do arquivo enviado. */
  label: string
}

/** Lote como a tela de histórico mostra. Datas em texto: ISO e `AAAA-MM-DD`. */
export interface ImportBatchSummary {
  id: string
  kind: ImportFileKind
  label: string | null
  accountName: string | null
  createdAt: string
  periodStart: string | null
  periodEnd: string | null
  totalRows: number
  newCount: number
  duplicateCount: number
  errorCount: number
  status: ImportBatchRecord['status']
}

export interface ImportBatchRepository {
  findByFingerprint(userId: string, fingerprint: string): Promise<ImportBatchRecord | null>
  create(
    userId: string,
    input: {
      fingerprint: string
      label: string
      totalRows: number
      kind?: ImportFileKind
      accountId?: string | null
    },
  ): Promise<ImportBatchRecord>
  finish(
    userId: string,
    id: string,
    status: 'PROCESSED' | 'FAILED',
    counts: ImportBatchCounts,
  ): Promise<void>
  /** Hashes já presentes no ledger do usuário (leitura). */
  existingHashes(userId: string, hashes: readonly string[]): Promise<Set<string>>
  /** Lotes mais recentes primeiro (leitura para o histórico). */
  listRecent(userId: string, limit: number): Promise<ImportBatchSummary[]>
}

/**
 * Leitura de um PDF em memória: extrai o texto (a biblioteca fica em `infra/`) e aplica o parser
 * do layout reconhecido, ou o de `kind` quando o dono escolheu o tipo. Falha com `FileImportError`.
 */
export interface PdfReaderPort {
  read(
    bytes: Uint8Array,
    options: { password?: string; kind?: PdfImportKind },
  ): Promise<ParseResult>
}

export interface ImportDeps {
  ledger: Pick<LedgerService, 'createTransaction'>
  accounts: ImportAccountsPort
  categories: ImportCategoriesPort
  batches: ImportBatchRepository
  /** Matching com previstos (ADR-020); ausente desliga. */
  matchPlanned?: (userId: string, transactionId: string) => Promise<MatchIncomingResult>
  /** Regras de categorização (FC2-F4-03); sem elas o lançamento entra como veio. */
  rules?: Pick<RulesService, 'classify'>
}

/** Dependências da importação de arquivo: as do lote normalizado mais a leitura de PDF. */
export interface FileImportDeps extends ImportDeps {
  pdf: PdfReaderPort
}

export interface ImportContext {
  userId: string
}
