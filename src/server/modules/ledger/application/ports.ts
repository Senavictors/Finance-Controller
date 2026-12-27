import type { LinkRefs } from '../domain/links'
import type { PeriodChange } from '../domain/period-lock'
import type {
  AccountKind,
  Buckets,
  LedgerTxn,
  NewLedgerTxn,
  ReviewState,
  TxnKind,
  TxnLinks,
  TxnStatus,
} from '../domain/types'

/**
 * Handle opaco do cliente transacional (o `Prisma.TransactionClient` da transação aberta pelo
 * ledger, ou o undo log em memória). Serve para um repositório de OUTRO módulo escrever as
 * próprias tabelas na mesma transação do ledger. Não leia campos dele: use `prismaClientOf`
 * (Prisma) ou `memoryTxOf` (testes), exportados por `@/server/modules/ledger`. Escrever em
 * `transactions`/`account_balances` por ele é proibido (guard `ledger-boundaries`).
 */
export interface TransactionHandle {
  readonly backend: 'prisma' | 'memory'
}

/** Conta como o ledger a enxerga (o CRUD de contas é da FC2-F1-02). */
export interface LedgerAccount {
  id: string
  userId: string
  type: AccountKind
  /** Só para mensagens (trava por período). */
  name?: string
  isArchived: boolean
  /** Cheque especial, centavos (>= 0). */
  overdraftLimit: number
  /** Só `CREDIT_CARD`. */
  creditLimit: number | null
}

/** Linha do cache `AccountBalance` (ADR-019). */
export interface BalanceRow {
  accountId: string
  userId: string
  balanceCleared: number
  balancePending: number
  balancePlanned: number
  version: number
}

export interface TxnListFilter {
  /** Inclusivo, meio-dia UTC. */
  from?: Date
  /** Inclusivo, meio-dia UTC. */
  to?: Date
  accountId?: string
  /**
   * Um status ou vários (`IN`). Array vazio não casa com nenhum lançamento (semântica de `IN ()`).
   */
  status?: TxnStatus | readonly TxnStatus[]
  /** Lançamentos de uma categoria. */
  categoryId?: string
  /**
   * Chaves de idempotência que começam com o prefixo (ex.: `<seriesId>:`). Parametrizado:
   * `%` e `_` no prefixo valem como texto literal. O escopo por `userId` usa o índice único
   * `(userId, occurrenceKey)`.
   */
  occurrenceKeyPrefix?: string
  /** `importHash` exato (único por usuário). */
  importHash?: string
  /** Busca textual (descrição), sem diferenciar maiúsculas. */
  q?: string
  /** Lançamentos de uma fatura. */
  statementId?: string
  /** Lançamentos de uma série recorrente. */
  seriesId?: string
  /** Estornos de um lançamento. */
  refundOfId?: string
  /** Estornos de vários lançamentos. Array vazio não casa com nenhum. */
  refundOfIds?: readonly string[]
  /** Só estes ids. Array vazio não casa com nenhum. */
  ids?: readonly string[]
  kind?: TxnKind
  review?: ReviewState
  /** Só os lançamentos destes dias (meio-dia UTC). Array vazio não casa com nenhum. */
  dates?: readonly Date[]
  /** Id do último item da página anterior. */
  cursor?: string
  limit: number
}

export interface TxnPage {
  items: LedgerTxn[]
  nextCursor: string | null
}

/** Campos de um lançamento que o repositório sabe atualizar. */
export type TxnPatch = Partial<TxnLinks> &
  Partial<
    Pick<
      LedgerTxn,
      | 'accountId'
      | 'categoryId'
      | 'merchantId'
      | 'kind'
      | 'status'
      | 'amount'
      | 'date'
      | 'postedDate'
      | 'description'
      | 'notes'
      | 'tags'
      | 'excludeFromBudget'
      | 'userLocked'
      | 'review'
    >
  >

/** Escrita do Inbox: `snoozedUntil: null` cancela o adiamento. */
export interface ReviewStatePatch {
  review?: ReviewState
  snoozedUntil?: Date | null
}

/** Parte de um reembolso ligada a um gasto (`refund_allocations`, FC2-EX-22). */
export interface RefundAllocationRow {
  refundId: string
  expenseId: string
  /** Centavos, > 0. */
  amountCents: number
}

export interface RefundAllocationFilter {
  refundIds?: readonly string[]
  expenseIds?: readonly string[]
}

/** Leituras (dentro ou fora de transação). Todas filtram por `userId` (RN-08). */
export interface LedgerReader {
  findAccount(userId: string, accountId: string): Promise<LedgerAccount | null>
  /** Data da última conferência não desfeita da conta (trava por período); `null` se não há. */
  findReconciledUntil(userId: string, accountId: string): Promise<Date | null>
  listAccounts(userId: string, opts?: { includeArchived?: boolean }): Promise<LedgerAccount[]>
  findBalance(userId: string, accountId: string): Promise<BalanceRow | null>
  listBalances(userId: string): Promise<BalanceRow[]>
  findTxn(userId: string, id: string): Promise<LedgerTxn | null>
  /** Pernas de um par (`transferId`), de qualquer conta do usuário. */
  findTransferLegs(userId: string, transferId: string): Promise<LedgerTxn[]>
  /** Confere se categoria/merchant informados pertencem ao usuário. */
  refsExist(
    userId: string,
    refs: { categoryId?: string | null; merchantId?: string | null },
  ): Promise<{ category: boolean; merchant: boolean }>
  listTransactions(userId: string, filter: TxnListFilter): Promise<TxnPage>
  /** Partes de reembolso pelos filtros informados (juntos valem como E). */
  listRefundAllocations(
    userId: string,
    filter: RefundAllocationFilter,
  ): Promise<RefundAllocationRow[]>
  /** Adiamentos dos lançamentos `NEEDS_REVIEW`: id -> data até a qual ficam fora da fila. */
  listReviewSnoozes(userId: string): Promise<Map<string, Date>>
  /** Lançamento pela chave de idempotência (`occurrenceKey`, única por usuário). */
  findTxnByOccurrenceKey(userId: string, occurrenceKey: string): Promise<LedgerTxn | null>
  /**
   * Como `sumByBucket`, mas só com os lançamentos de `date <= untilDate` (inclusivo, meio-dia
   * UTC): saldo da conta numa data (conciliação, FC2-F1-04).
   */
  sumByBucketUntil(userId: string, accountId: string, untilDate: Date): Promise<Buckets>
  /**
   * Confere se fatura, série e lote de importação informados pertencem ao usuário (RN-08:
   * a FK sozinha aceitaria o id de outro usuário). Vínculos `null` contam como existentes.
   */
  linkRefsExist(
    userId: string,
    refs: Pick<LinkRefs, 'statementId' | 'seriesId' | 'importBatchId'>,
  ): Promise<{ statement: boolean; series: boolean; importBatch: boolean }>
}

/**
 * Operações de escrita, só disponíveis dentro de `withTransaction`: lançamentos e
 * `AccountBalance` mudam juntos ou não mudam (RN-02). Único ponto do sistema autorizado a
 * escrever em `transactions`/`account_balances` (guard em `tests/guards`).
 */
export interface LedgerTx extends LedgerReader {
  /** Handle opaco desta transação, para repositórios de outros módulos (ver `TransactionHandle`). */
  readonly handle: TransactionHandle
  /**
   * Trava as linhas (`SELECT ... FOR UPDATE`, filtrando por `userId`) numa ordem determinística
   * do banco e devolve o estado **commitado atual** das que existem (ids apagados por outra
   * transação, ou de outro usuário, simplesmente não voltam). Todo use-case que lê um
   * lançamento para calcular delta sobre ele DEVE ler por aqui: sem lock, duas requisições
   * simultâneas sobre o mesmo id aplicariam o delta duas vezes (READ COMMITTED).
   * O lock vale até o fim da transação.
   */
  lockTxns(userId: string, ids: string[]): Promise<LedgerTxn[]>
  /** Cria a parte ou troca o valor dela (única por reembolso e gasto). Lançamentos já travados. */
  saveRefundAllocation(userId: string, row: RefundAllocationRow): Promise<void>
  deleteRefundAllocations(
    userId: string,
    refundId: string,
    expenseIds: readonly string[],
  ): Promise<void>
  insertTxns(rows: NewLedgerTxn[]): Promise<LedgerTxn[]>
  updateTxn(userId: string, id: string, patch: TxnPatch): Promise<LedgerTxn>
  /** Grava o estado de revisão e o adiamento de um lançamento já travado por `lockTxns`. */
  updateReviewState(userId: string, id: string, patch: ReviewStatePatch): Promise<LedgerTxn>
  /**
   * Travar/destravar em lote (`CLEARED` <-> `RECONCILED`): os dois status são o mesmo balde, o
   * saldo não muda. Só altera linhas que estão em `from`; devolve quantas mudaram.
   */
  switchReconciled(userId: string, ids: string[], from: 'CLEARED' | 'RECONCILED'): Promise<number>
  /** Devolve quantas linhas foram apagadas; quem chama confere contra `ids.length`. */
  deleteTxns(userId: string, ids: string[]): Promise<number>
  /**
   * Incremento atômico do cache (nunca ler-somar-gravar): cria a linha se faltar, soma os
   * deltas e incrementa `version`. Também serve para travar a linha (delta zero).
   */
  incrementBalance(userId: string, accountId: string, delta: Buckets): Promise<BalanceRow>
  /** Substitui os três baldes (reconstrução). Não altera `version`. */
  setBalance(userId: string, accountId: string, buckets: Buckets): Promise<BalanceRow>
  /**
   * Garante a linha de `AccountBalance` da conta (zerada se não existir), sem alterar uma linha
   * existente. Idempotente e seguro sob concorrência (`INSERT ... ON CONFLICT DO NOTHING`).
   */
  ensureBalance(userId: string, accountId: string): Promise<BalanceRow>
  /**
   * Trava, em ordem crescente, as chaves de idempotência informadas (Postgres:
   * `pg_advisory_xact_lock` por `(userId, chave)`), até o fim da transação. Serializa
   * `upsertPlannedByOccurrenceKey` concorrentes na mesma chave, inclusive quando a linha ainda
   * não existe. Vem ANTES dos locks de linha na ordem global.
   */
  lockOccurrenceKeys(userId: string, occurrenceKeys: string[]): Promise<void>
  /** Soma `amount` do ledger da conta por balde (`CLEARED+RECONCILED`, `PENDING`, `PLANNED`). */
  sumByBucket(userId: string, accountId: string): Promise<Buckets>
}

export interface TransactionOptions {
  /** Tempo máximo da transação interativa, em ms. Omitido: o padrão do repositório (15 s). */
  timeoutMs?: number
}

export interface LedgerRepository extends LedgerReader {
  /** `findReconciledUntil` de várias contas numa consulta só; sem conferência, fora do mapa. */
  findReconciledUntilByAccount(
    userId: string,
    accountIds: readonly string[],
  ): Promise<Map<string, Date>>
  /** Executa `fn` em uma única transação de banco; qualquer erro desfaz tudo. */
  withTransaction<T>(fn: (tx: LedgerTx) => Promise<T>, options?: TransactionOptions): Promise<T>
}

export interface LedgerMutationEvent {
  userId: string
  type: 'CREATE' | 'UPDATE' | 'DELETE' | 'STATUS' | 'TRANSFER' | 'REBUILD'
  accountIds: string[]
  transactionIds: string[]
  at: Date
}

/** Dependências injetadas em todo use-case (teste determinístico, ADR-025). */
export interface LedgerDeps {
  repo: LedgerRepository
  /** Preenchido só dentro de uma unit of work: mudanças a conferir no fim dela. */
  periodChanges?: PeriodChange[]
  clock: () => Date
  /** UUID v4 (`transferId`). */
  uuid: () => string
  /**
   * Hook `afterLedgerMutation`: no-op nesta task; F3 plugará invalidação de projeções.
   * Roda depois do commit; falha aqui não desfaz a mutação.
   */
  afterLedgerMutation?: (event: LedgerMutationEvent) => void | Promise<void>
}

export interface LedgerContext {
  userId: string
}
