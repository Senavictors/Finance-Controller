import type { CardsDeps } from '@/server/modules/cards'
import type { DebtsDeps } from '@/server/modules/debts'
import type { LedgerService, TransactionHandle } from '@/server/modules/ledger'
import type { GoalRecord } from '../domain/types'

export type NewGoal = Omit<GoalRecord, 'createdAt' | 'updatedAt'>

export type GoalPatch = Partial<
  Pick<
    GoalRecord,
    | 'name'
    | 'targetCents'
    | 'currentCents'
    | 'targetDate'
    | 'priority'
    | 'accountId'
    | 'loanId'
    | 'categoryId'
    | 'status'
    | 'notes'
  >
>

/**
 * Persistência de metas. Toda operação é escopada por `userId`; `tx` (handle do unit of work do
 * ledger) faz a escrita entrar na mesma transação dos lançamentos. Só escreve em `goals`.
 */
export interface GoalRepository {
  insert(goal: NewGoal, tx?: TransactionHandle): Promise<GoalRecord>
  find(userId: string, id: string, tx?: TransactionHandle): Promise<GoalRecord | null>
  list(userId: string, tx?: TransactionHandle): Promise<GoalRecord[]>
  update(
    userId: string,
    id: string,
    patch: GoalPatch,
    tx?: TransactionHandle,
  ): Promise<GoalRecord | null>
  /** Trava a linha da meta até o fim da transação; releia DEPOIS de travar. */
  lock(userId: string, id: string, tx: TransactionHandle): Promise<void>
  /** Serializa quem atribui ou reescreve a ordem das prioridades do usuário. */
  lockPriorities(userId: string, tx: TransactionHandle): Promise<void>
}

export interface CategoryOwnership {
  exists(userId: string, categoryId: string): Promise<boolean>
}

export interface GoalsDeps {
  goals: GoalRepository
  ledger: LedgerService
  /** Leitura de dívidas pela API pública do módulo `debts`. */
  debts: DebtsDeps
  /** Dependências de cartões sem o ledger: ele é ligado à transação da conversão. */
  cards: Omit<CardsDeps, 'ledger'>
  categories: CategoryOwnership
  clock: () => Date
  /** Ids de metas; chamado antes de abrir a transação. */
  newId: () => string
}
