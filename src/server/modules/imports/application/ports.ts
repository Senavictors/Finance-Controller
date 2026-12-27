import type {
  CategorySource,
  LedgerService,
  ReviewState,
  TransactionHandle,
  TxnKind,
  TxnSource,
} from '@/server/modules/ledger'
import type { MatchingDeps } from '@/server/modules/matching'
import type { OwnerIdentifiers } from '@/server/modules/owner-identifiers/domain/identifiers'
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
  /** Emissor do cartão: reconhece o Pix para ele (FC2-EX-20). */
  issuerKey?: string | null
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
  /** O que o lote já registrou: um reenvio acrescenta, não substitui. */
  mergeLog?: MergeLogEntry[]
}

export interface ImportBatchCounts {
  totalRows: number
  newCount: number
  duplicateCount: number
  errorCount: number
  periodStart: Date | null
  periodEnd: Date | null
  errorLog: unknown[] | null
  /** Previstos que absorveram lançamentos do lote (ausente: não altera a coluna). */
  mergedManualCount?: number
  ambiguousCount?: number
  mergeLog?: MergeLogEntry[]
}

/** O lado que já existia antes de virar transferência, para o desfazer recriá-lo. */
export interface ConvertedOriginal {
  accountId: string
  kind: 'EXPENSE' | 'INCOME'
  /** Centavos, assinado. */
  amount: number
  /** ISO. */
  date: string
  postedDate: string | null
  description: string
  rawDescription: string | null
  notes: string | null
  tags: string[]
  categoryId: string | null
  categorySource: CategorySource | null
  aiConfidence: number | null
  merchantId: string | null
  status: 'PENDING' | 'CLEARED'
  source: TxnSource
  review: ReviewState
  excludeFromBudget: boolean
  importHash: string | null
  importBatchId: string | null
  occurrenceKey: string | null
}

/** O que a importação fez além de criar lançamentos; o desfazer lê daqui. */
export type MergeLogEntry =
  | {
      /** O matching com previstos. */
      type: 'PLANNED_ABSORBED'
      /** Lançamento que ficou (o previsto confirmado). */
      transactionId: string
      /** Lançamento importado que foi removido. */
      removedId: string
    }
  | {
      type: 'TRANSFER_CONVERTED'
      /** Perna criada pelo lote. */
      transactionId: string
      original: ConvertedOriginal
    }
  | {
      /** Transferência que o lote criou do zero (FC2-EX-21): uma entrada por perna. */
      type: 'TRANSFER_CREATED'
      transactionId: string
    }
  | {
      type: 'CARD_PAYMENT_CREATED'
      /** Perna de saída, na conta. */
      transactionId: string
      cardAccountId: string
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

/** Lançamento já gravado, visto pela detecção de duplicados. */
export interface ExistingEntry {
  id: string
  accountId: string
  date: Date
  /** Centavos, assinado. */
  amount: number
  status: 'PLANNED' | 'PENDING' | 'CLEARED' | 'RECONCILED'
  source: string
  seriesId: string | null
  description: string
  rawDescription: string | null
  notes: string | null
  importHash: string | null
  /** Veio de um lote de arquivo (e não do lote normalizado, de tela ou de tool). */
  fromFile: boolean
  kind?: TxnKind
  tags?: string[]
  refundOfId?: string | null
  /** Gasto com parte de reembolso ligada (FC2-EX-22): já não está inteiro em aberto. */
  hasRefundPart?: boolean
  transferId?: string | null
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
  /**
   * Acrescenta ao `merge_log` na transação do item (`tx`): se o processo cair no meio do lote,
   * o que já foi convertido continua desfazível.
   */
  appendMergeLog?(
    userId: string,
    id: string,
    entries: readonly MergeLogEntry[],
    tx?: TransactionHandle,
  ): Promise<void>
  /** Lote desfeito que vai receber lançamentos de novo: volta a `PENDING`, com o log vazio. */
  reopen?(userId: string, id: string): Promise<void>
  /** Hashes já presentes no ledger do usuário (leitura). */
  existingHashes(userId: string, hashes: readonly string[]): Promise<Set<string>>
  /** Lançamentos das contas no período, para reconhecer o que entrou por outro caminho. */
  listEntries(
    userId: string,
    input: { accountIds: readonly string[]; from: Date; to: Date },
  ): Promise<ExistingEntry[]>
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
  ledger: Pick<LedgerService, 'createTransaction'> &
    Partial<Pick<LedgerService, 'setTransactionLinks'>>
  /**
   * Conciliação (FC2-EX-20): reconhece transferência entre contas próprias e pagamento de
   * fatura na hora de gravar. Ausente desliga.
   */
  conciliation?: MatchingDeps
  /**
   * Grava estorno já vinculado à fatura do cartão (FC2-EX-16); em outras contas é um
   * lançamento comum. `cardNotConfigured`: cartão sem ciclo, ficou sem fatura.
   */
  createRefund: (
    userId: string,
    input: Parameters<LedgerService['createTransaction']>[1],
  ) => Promise<
    Awaited<ReturnType<LedgerService['createTransaction']>> & { cardNotConfigured?: boolean }
  >
  accounts: ImportAccountsPort
  categories: ImportCategoriesPort
  batches: ImportBatchRepository
  /** Última conferência de cada conta (trava por período); ausente não separa itens. */
  reconciledUntil?: (
    userId: string,
    accountIds: readonly string[],
  ) => Promise<ReadonlyMap<string, Date>>
  /** Matching com previstos (ADR-020); ausente desliga. */
  matchPlanned?: (userId: string, transactionId: string) => Promise<MatchIncomingResult>
  /** Cadastro do dono (FC2-EX-21); ausente ou vazio mantém o comportamento sem cadastro. */
  ownerIdentifiers?: (userId: string) => Promise<OwnerIdentifiers>
  /** Contas PJ além das do tipo `BUSINESS` (a de faturamento do perfil MEI). */
  businessAccountIds?: (userId: string) => Promise<readonly string[]>
  /** Regras de categorização (FC2-F4-03); sem elas o lançamento entra como veio. */
  rules?: Pick<RulesService, 'classify'>
}

/** Lote como o desfazer precisa dele. */
export interface UndoableBatch {
  id: string
  status: ImportBatchRecord['status']
  createdAt: Date
  /** Última gravação no lote; diz se um lote `PENDING` ainda está em andamento. */
  updatedAt?: Date
  mergeLog: MergeLogEntry[]
}

/** Lançamento ligado a um lote, com o que decide se o desfazer pode apagá-lo. */
export interface BatchTransaction {
  id: string
  date: Date
  /** Centavos, assinado. */
  amount: number
  description: string
  status: 'PLANNED' | 'PENDING' | 'CLEARED' | 'RECONCILED'
  source: string
  createdAt: Date
  userLocked: Record<string, boolean>
  transferId: string | null
  seriesId: string | null
  occurrenceKey: string | null
  /** Estornos (fora os de `refundIds`), parcelas ou aportes de meta apontando para ele. */
  hasDependents: boolean
  /** Estornos vinculados: se o desfazer apagar todos, não seguram o original. */
  refundIds?: string[]
}

/** Histórico e desfazer. Só lê lançamentos: quem apaga é o ledger. */
export interface ImportHistoryRepository {
  listRecent(userId: string, limit: number): Promise<ImportBatchSummary[]>
  findBatch(userId: string, id: string): Promise<UndoableBatch | null>
  listTransactions(userId: string, batchId: string): Promise<BatchTransaction[]>
  markUndone(userId: string, id: string): Promise<void>
}

export interface UndoImportDeps {
  ledger: Pick<LedgerService, 'runInTransaction'>
  history: ImportHistoryRepository
  /** Recalcula as faturas do cartão depois de apagar um pagamento. */
  refreshCard?: (userId: string, cardAccountId: string) => Promise<void>
  clock?: () => Date
}

export interface SavedCsvMapping {
  accountId: string
  accountName: string
  /** JSON salvo: `csvMappingSchema` mais `headerSignature`. */
  mapping: unknown
  updatedAt: string
}

export interface ImportMappingRepository {
  find(userId: string, accountId: string): Promise<SavedCsvMapping | null>
  list(userId: string): Promise<SavedCsvMapping[]>
  save(userId: string, accountId: string, mapping: object): Promise<void>
  /** `false` quando a conta não tinha mapeamento. */
  remove(userId: string, accountId: string): Promise<boolean>
}

/** Importação anterior que se parece com a atual (aviso na prévia). */
export interface PreviousImport {
  createdAt: Date
  /** `true`: mesmo conteúdo; `false`: mesma conta e mesmo período. */
  sameContent: boolean
}

export type FindPreviousImport = (
  userId: string,
  input: { fingerprint: string; accountId: string; from: Date; to: Date },
) => Promise<PreviousImport | null>

/** Dependências da importação de arquivo: as do lote normalizado mais a leitura de PDF. */
export interface FileImportDeps extends ImportDeps {
  pdf: PdfReaderPort
  /** Mapeamento de CSV por conta; ausente desliga. */
  mappings?: ImportMappingRepository
  findPreviousImport?: FindPreviousImport
}

export interface ImportContext {
  userId: string
}
