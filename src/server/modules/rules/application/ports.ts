import type { LedgerTxn } from '@/server/modules/ledger'

import type { RuleOrigin, RuleStage } from '../domain/types'

/** Linha da tabela `Rule`; `conditions` e `actions` são JSON a validar na leitura. */
export interface RuleRecord {
  id: string
  name: string
  stage: RuleStage
  priority: number
  origin: RuleOrigin
  isActive: boolean
  conditions: unknown
  actions: unknown
  hits: number
  lastHitAt: Date | null
  createdAt: Date
}

export type RuleData = Pick<
  RuleRecord,
  'name' | 'stage' | 'priority' | 'isActive' | 'conditions' | 'actions'
>

/** Todas as operações filtram por `userId`. */
export interface RuleRepository {
  list(userId: string): Promise<RuleRecord[]>
  create(userId: string, data: RuleData & { origin: RuleOrigin }): Promise<RuleRecord>
  update(userId: string, id: string, patch: Partial<RuleData>): Promise<RuleRecord | null>
  delete(userId: string, id: string): Promise<boolean>
  recordHits(userId: string, hits: ReadonlyMap<string, number>, at: Date): Promise<void>
}

export interface RuleCategoryRef {
  id: string
  type: 'INCOME' | 'EXPENSE'
  isArchived: boolean
}

export interface RuleTxnPatch {
  categoryId?: string
  merchantId?: string
  tags?: string[]
  excludeFromBudget?: boolean
}

export interface RulesDeps {
  rules: RuleRepository
  categories: { listByUser(userId: string): Promise<RuleCategoryRef[]> }
  transactions: {
    /** Todos os lançamentos do dono. */
    list(userId: string): Promise<LedgerTxn[]>
    /** Grava como `SYSTEM` (respeita `userLocked`); categoria entra com `categorySource` RULE. */
    apply(userId: string, id: string, patch: RuleTxnPatch): Promise<void>
  }
  merchants: { resolve(userId: string, name: string): Promise<{ id: string } | null> }
  clock: () => Date
}
