/**
 * Portas e contratos da captura (FC2-F2-03). Implementações Prisma em `infra/`; testes usam
 * ledger e cartões em memória. Toda leitura filtra por `userId`.
 */
import type { MatchIncomingResult } from '@/server/modules/recurring'
import type { CardsService } from '@/server/modules/cards'
import type { LedgerService } from '@/server/modules/ledger'
import type { RulesService } from '@/server/modules/rules'
import type { CycleSettings } from '../domain/cycle'

export type CaptureKind = 'EXPENSE' | 'INCOME' | 'TRANSFER'
export type CaptureSource = 'QUICKADD' | 'BOT' | 'MANUAL'
export type CaptureLockedField = 'categoryId' | 'accountId' | 'amount' | 'date'

/** Entrada já validada pelo Zod (`http/schemas.ts`); datas ao meio-dia UTC. */
export interface CaptureInput {
  /** UUID gerado pelo cliente: chave de idempotência e token de desfazer. */
  clientRequestId: string
  kind: CaptureKind
  isRefund: boolean
  /** Total, centavos (> 0). */
  amountCents: number
  installments: { count: number } | null
  description: string
  accountId: string
  toAccountId: string | null
  categoryId: string | null
  date: Date
  tags: string[]
  source: CaptureSource
  rawText?: string
  userLockedFields: CaptureLockedField[]
}

export type CaptureDraftInput = Pick<
  CaptureInput,
  | 'kind'
  | 'isRefund'
  | 'amountCents'
  | 'installments'
  | 'accountId'
  | 'toAccountId'
  | 'categoryId'
  | 'date'
>

export interface CaptureResult {
  /** 1 (simples), 2 (transferência: origem, destino) ou N (parcelas). */
  transactionIds: string[]
  purchaseId: string | null
  statement: null | { key: string; dueDate: string; closingDate: string; isCurrent: boolean }
  impactsCycleCash: boolean
  /** `PLANNED` = data futura. No cartão o lançamento pode estar `PENDING` no ledger. */
  status: 'CLEARED' | 'PLANNED'
  undoToken: string
  duplicate: boolean
  /** Presente quando há previsto correspondente: confirmado, ou candidatos para o dono. */
  match?: {
    confirmedPlanned: boolean
    candidates: Array<{ id: string; name: string; date: string; amount: number }>
  }
}

export interface CaptureAccount {
  id: string
  name: string
  type: string
  issuerKey: string | null
  isArchived: boolean
  creditLimit: number | null
  closingDay: number | null
  dueDay: number | null
}

export interface CaptureCategory {
  id: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  icon: string | null
  colorKey: string | null
  parentId: string | null
  isArchived: boolean
}

/** Listas na ordem do usuário. */
export interface CaptureAccountsReader {
  listByUser(userId: string): Promise<CaptureAccount[]>
  findById(userId: string, id: string): Promise<CaptureAccount | null>
}

export interface CaptureCategoriesReader {
  listByUser(userId: string): Promise<CaptureCategory[]>
  findById(userId: string, id: string): Promise<CaptureCategory | null>
}

export interface CapturePurchase {
  purchaseId: string
  /** Lançamentos das parcelas, na ordem. */
  transactionIds: string[]
}

export interface CapturePurchaseReader {
  findByTransaction(userId: string, transactionId: string): Promise<CapturePurchase | null>
}

export interface CaptureHistoryReader {
  /** Conta (não arquivada) da despesa/entrada manual ou quick-add criada por último. */
  findLastCaptureAccountId(userId: string): Promise<string | null>
}

export interface CycleSettingsReader {
  read(userId: string): Promise<CycleSettings>
}

export interface CaptureMerchantsPort {
  resolve(userId: string, description: string): Promise<{ id: string } | null>
  refresh(userId: string, merchantId: string): Promise<void>
}

export interface CaptureDeps {
  /** Matching com previstos (ADR-020); ausente desliga. */
  matchPlanned?: (userId: string, transactionId: string) => Promise<MatchIncomingResult>
  /** Compra à vista no cartão que assume a ocorrência de uma série (FC2-EX-13). */
  adoptOccurrence?: (userId: string, transactionId: string) => Promise<MatchIncomingResult>
  ledger: Pick<
    LedgerService,
    | 'createTransaction'
    | 'createTransfer'
    | 'runInTransaction'
    | 'deleteTransaction'
    | 'getTransaction'
    | 'listTransactions'
    | 'setTransactionLinks'
    | 'updateTransaction'
  >
  cards: Pick<CardsService, 'createCardPurchase' | 'deleteCardPurchase'>
  accounts: CaptureAccountsReader
  categories: CaptureCategoriesReader
  purchases: CapturePurchaseReader
  history: CaptureHistoryReader
  cycleSettings: CycleSettingsReader
  merchants: CaptureMerchantsPort
  /** Regras de categorização (FC2-F4-03). */
  rules?: Pick<RulesService, 'classify'>
  /** Relógio injetável: define o "hoje" de São Paulo e o prazo de desfazer. */
  clock: () => Date
}
