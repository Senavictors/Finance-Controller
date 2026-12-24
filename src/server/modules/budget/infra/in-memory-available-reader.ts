import type { AvailableReader, CashAccountRow } from '../application/ports'
import {
  isIncomeRow,
  type InstallmentRef,
  type PlannedRow,
  type StatementDue,
} from '../domain/due-items'

type Owned<T> = T & { userId: string }

export interface InMemoryAvailableStore {
  /** Só contas de caixa ativas (o filtro por tipo é do Prisma). */
  accounts: Array<Owned<CashAccountRow>>
  planned: Array<Owned<PlannedRow>>
  statements: Array<Owned<StatementDue>>
  settled: Array<Owned<InstallmentRef>>
}

function strip<T extends { userId: string }>(item: T): Omit<T, 'userId'> {
  const copy: Omit<T, 'userId'> & { userId?: string } = { ...item }
  delete copy.userId
  return copy
}

/** Leitor em memória para testes, com o mesmo escopo por `userId` do Prisma. */
export function createInMemoryAvailableReader(seed: Partial<InMemoryAvailableStore> = {}) {
  const store: InMemoryAvailableStore = {
    accounts: [],
    planned: [],
    statements: [],
    settled: [],
    ...seed,
  }
  const own = <T extends { userId: string }>(list: T[], userId: string) =>
    list.filter((item) => item.userId === userId)

  const reader: AvailableReader = {
    async listCashAccounts(userId) {
      return own(store.accounts, userId).map(strip)
    },
    async findNextIncomeDate(userId, accountIds) {
      const dates = own(store.planned, userId)
        .filter((row) => accountIds.includes(row.accountId) && isIncomeRow(row))
        .map((row) => row.date)
        .sort()
      return dates[0] ?? null
    },
    async listPlanned(userId, { accountIds, until }) {
      return own(store.planned, userId)
        .filter((row) => accountIds.includes(row.accountId) && row.date <= until)
        .map(strip)
    },
    async listStatements(userId, { until }) {
      return own(store.statements, userId)
        .filter((row) => row.totalCents > 0 && row.dueDate <= until)
        .map(strip)
    },
    async listSettledInstallments(userId, loanIds) {
      return own(store.settled, userId)
        .filter((row) => loanIds.includes(row.loanId))
        .map(strip)
    },
  }
  return { reader, store }
}
