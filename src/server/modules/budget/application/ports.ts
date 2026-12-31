import type { DebtObligation } from '@/server/modules/debts'
import type { CycleMode } from '../domain/cycle'
import type { InstallmentRef, PlannedRow, StatementDue } from '../domain/due-items'
import type { BudgetLedgerRow } from '../domain/ledger-rows'
import type { BudgetBucket } from '../domain/types'

export interface BudgetSettings {
  cycleMode: CycleMode
  cushionCents: number
}

export interface BudgetCycleRecord {
  id: string
  userId: string
  /** `YYYY-MM-DD`. */
  startDate: string
  endDate: string
  flexCents: number
  cushionCents: number
  expectedIncomeCents: number | null
}

export interface BudgetLineRecord {
  id: string
  cycleId: string
  bucket: BudgetBucket
  categoryId: string | null
  label: string
  /** NON_MONTHLY: valor ANUAL. FIXED e FLEX: valor do ciclo. */
  plannedCents: number
}

export type BudgetLineData = Omit<BudgetLineRecord, 'id' | 'cycleId'>

export interface BudgetCategory {
  id: string
  /** Chave estável; os limites a usam só para nomear o restante (FC2-EX-38, RN-05). */
  key?: string
  name: string
  parentId: string | null
  icon: string | null
  colorKey: string | null
  isArchived: boolean
}

export interface CycleWrite {
  startDate: string
  endDate: string
  flexCents?: number
  cushionCents?: number
  expectedIncomeCents?: number | null
}

/** Porta de persistência. Toda operação é escopada por `userId` (linhas, via o ciclo). */
export interface BudgetRepository {
  /** Devolve os defaults do schema se o usuário não tiver `UserSettings`. */
  getSettings(userId: string): Promise<BudgetSettings>
  findCycle(
    userId: string,
    startDate: string,
  ): Promise<{ cycle: BudgetCycleRecord; lines: BudgetLineRecord[] } | null>
  /** Cria ou atualiza por `(userId, startDate)`; campo omitido é preservado no update. */
  upsertCycle(
    userId: string,
    data: CycleWrite,
    defaults: { flexCents: number; cushionCents: number },
  ): Promise<BudgetCycleRecord>
  /** Ciclo mais recente do usuário com início ANTES de `startDate` (herança do orçamento). */
  findLatestCycleBefore(
    userId: string,
    startDate: string,
  ): Promise<{ cycle: BudgetCycleRecord; lines: BudgetLineRecord[] } | null>
  /**
   * Cria o ciclo já com as linhas, de forma atômica. Se o ciclo `(userId, startDate)` já existe
   * (criação concorrente), não grava nada e devolve o existente.
   */
  createCycleWithLines(
    userId: string,
    data: Required<CycleWrite>,
    lines: readonly BudgetLineData[],
  ): Promise<{ cycle: BudgetCycleRecord; lines: BudgetLineRecord[] }>
  findLine(userId: string, lineId: string): Promise<BudgetLineRecord | null>
  listLines(userId: string, cycleId: string): Promise<BudgetLineRecord[]>
  insertLine(userId: string, cycleId: string, data: BudgetLineData): Promise<BudgetLineRecord>
  updateLine(userId: string, lineId: string, data: BudgetLineData): Promise<BudgetLineRecord | null>
  /** `false` se a linha não existe ou é de outro usuário. */
  deleteLine(userId: string, lineId: string): Promise<boolean>
  /** Categorias de DESPESA do usuário, inclusive arquivadas. */
  listExpenseCategories(userId: string): Promise<BudgetCategory[]>
  /**
   * Somente leitura do ledger: despesas e estornos não `PLANNED` com data na janela. Parcelas de
   * cartão `PLANNED` com data `<= today` já são gasto (o sync de status pode não ter rodado) e
   * voltam como `PENDING`. Só o módulo `ledger` grava lançamentos.
   */
  listCycleTransactions(
    userId: string,
    window: { start: string; end: string; today: string },
  ): Promise<BudgetLedgerRow[]>
}

/** Subconjunto do serviço público de `income` usado para descobrir o dia do pagamento. */
export interface IncomeRulesReader {
  listIncomeRules(
    ctx: { userId: string },
    opts?: { activeOnly?: boolean },
  ): Promise<
    ReadonlyArray<{
      id: string
      payDay: number
      baseCents: number
      startDate: Date
      endDate: Date | null
    }>
  >
}

export interface BudgetDeps {
  repo: BudgetRepository
  income: IncomeRulesReader
}

// ---- engine Disponível (FC2-F3-02): somente leitura ----------------------------------

export interface CashAccountRow {
  id: string
  overdraftLimitCents: number
  /** `balanceCleared` e `balancePending` do cache `AccountBalance`. */
  balanceClearedCents: number
  balancePendingCents: number
}

/** Leituras agregadas da engine Disponível. Toda operação é escopada por `userId`. */
export interface AvailableReader {
  /** CHECKING, SAVINGS, WALLET e BUSINESS não arquivadas. */
  listCashAccounts(userId: string): Promise<CashAccountRow[]>
  /** Data do previsto de renda pendente mais antigo nessas contas, mesmo vencido. */
  findNextIncomeDate(userId: string, accountIds: readonly string[]): Promise<string | null>
  /** `PLANNED` dessas contas com data `<= until`. */
  listPlanned(
    userId: string,
    filter: { accountIds: readonly string[]; until: string },
  ): Promise<PlannedRow[]>
  /** Faturas com total positivo e vencimento `<= until`, pagas ou não. */
  listStatements(userId: string, filter: { until: string }): Promise<StatementDue[]>
  /** Parcelas pagas ou ignoradas destes contratos. */
  listSettledInstallments(userId: string, loanIds: readonly string[]): Promise<InstallmentRef[]>
}

export interface AvailableDeps {
  budget: BudgetDeps
  reader: AvailableReader
  /** `listPendingDebtObligations` do módulo `debts`. */
  listDebtObligations(
    userId: string,
    options: { until: Date; now: Date },
  ): Promise<DebtObligation[]>
}
