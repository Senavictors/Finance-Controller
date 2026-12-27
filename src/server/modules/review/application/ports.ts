import type { LedgerService, LedgerTxn } from '@/server/modules/ledger'
import type { MerchantMemoryList } from '@/server/modules/merchants'
import type { RulesService } from '@/server/modules/rules'

export interface ReviewCategory {
  id: string
  name: string
  type: 'INCOME' | 'EXPENSE'
  isArchived: boolean
}

export interface ReviewDeps {
  ledger: LedgerService
  categories: { listByUser(userId: string): Promise<ReviewCategory[]> }
  accounts: { list(userId: string): Promise<Array<{ id: string; name: string; type?: string }>> }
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
