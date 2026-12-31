import type { BudgetDeps } from '@/server/modules/budget'
import type { AttendanceOverrides } from '@/server/modules/income'
import type { LedgerService } from '@/server/modules/ledger'
import type { TransportCategory } from '../domain/categories'

/** Subconjunto do serviço público de `income` (dias presenciais). */
export interface TransportIncomeReader {
  listIncomeRules(
    ctx: { userId: string },
    opts?: { activeOnly?: boolean },
  ): Promise<
    ReadonlyArray<{
      perDayCents: number
      weekdays: readonly number[]
      extraDaysOff: readonly string[]
      attendanceOverrides: AttendanceOverrides
      startDate: Date
      endDate: Date | null
    }>
  >
}

export interface TransportCategoryReader {
  /** Todas as categorias do usuário, inclusive arquivadas, com a chave. */
  listCategories(userId: string): Promise<readonly TransportCategory[]>
}

export interface TransportOverviewDeps {
  /** Ciclo, linhas e lançamentos: os mesmos do Flex. */
  budget: BudgetDeps
  categories: TransportCategoryReader
  income: TransportIncomeReader
}

export interface MarkPurposeDeps {
  categories: TransportCategoryReader
  /** Única via de escrita em lançamentos. */
  ledger: Pick<LedgerService, 'runInTransaction'>
}

export type TransportDeps = TransportOverviewDeps & MarkPurposeDeps
