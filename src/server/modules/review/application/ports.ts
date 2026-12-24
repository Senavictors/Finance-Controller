import type { LedgerService, LedgerTxn, LedgerUnitOfWork } from '@/server/modules/ledger'
import type { MerchantMemoryList } from '@/server/modules/merchants'
import type { RulesService } from '@/server/modules/rules'

export interface ReviewStatePatch {
  review?: 'REVIEWED'
  snoozedUntil?: Date
}

/**
 * Estado de revisão do lançamento. Quem grava é o ledger (ADR-019): enquanto ele não expuser a
 * escrita, `canWrite` devolve `false` e nada é gravado por fora.
 */
export interface ReviewStateStore {
  /** Lançamentos adiados: id -> data até a qual ficam fora da fila. */
  snoozes(userId: string): Promise<Map<string, Date>>
  canWrite(uow: LedgerUnitOfWork): boolean
  write(uow: LedgerUnitOfWork, id: string, patch: ReviewStatePatch): Promise<void>
}

export interface ReviewCategory {
  id: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  isArchived: boolean
}

export interface ReviewDeps {
  ledger: LedgerService
  state: ReviewStateStore
  categories: { listByUser(userId: string): Promise<ReviewCategory[]> }
  accounts: { list(userId: string): Promise<Array<{ id: string; name: string }>> }
  rules: Pick<RulesService, 'classify' | 'listRules' | 'createRule' | 'updateRule'>
  merchants: {
    memory(userId: string, today: string): Promise<MerchantMemoryList>
    refresh(userId: string, merchantId: string): Promise<void>
  }
  /** Ids com possível par de transferência ou pagamento de fatura no período. */
  transferCandidates(userId: string, period: { from: Date; to: Date }): Promise<Set<string>>
  /** Hoje (AAAA-MM-DD) no fuso de negócio. */
  today: () => string
}

export type { LedgerTxn }
