import { PIX_TAG } from '@/server/modules/reports/domain/refund'
import { REFUND_TAG } from '@/server/modules/reports/domain/shared'
import type {
  BudgetCategory,
  BudgetCycleRecord,
  BudgetLineRecord,
  BudgetRepository,
  BudgetSettings,
} from '../application/ports'
import type { BudgetLedgerRow } from '../domain/ledger-rows'

export interface InMemoryBudgetStore {
  settings: Map<string, BudgetSettings>
  cycles: BudgetCycleRecord[]
  lines: BudgetLineRecord[]
  categories: Array<BudgetCategory & { userId: string }>
  transactions: Array<BudgetLedgerRow & { userId: string } & ReadFilterFlags>
}

/** Colunas que o Prisma só usa para filtrar e não fazem parte da linha lida. */
interface ReadFilterFlags {
  /** Parcela de compra em conta CREDIT_CARD. */
  isCardInstallment?: boolean
  /** Ocorrência de série recorrente. */
  seriesId?: string | null
  /** Estorno: `seriesId` do lançamento original. */
  refundOfSeriesId?: string | null
}

function withoutOwner<T extends { userId: string }>(item: T): Omit<T, 'userId'> {
  const copy: Omit<T, 'userId'> & { userId?: string } = { ...item }
  delete copy.userId
  return copy
}

/** Repositório em memória para testes, com o mesmo escopo por `userId` do Prisma. */
export function createInMemoryBudgetRepository(seed: Partial<InMemoryBudgetStore> = {}) {
  const store: InMemoryBudgetStore = {
    settings: new Map(),
    cycles: [],
    lines: [],
    categories: [],
    transactions: [],
    ...seed,
  }
  let sequence = 0
  const nextId = (prefix: string) => `${prefix}-${++sequence}`
  const owns = (userId: string, cycleId: string) =>
    store.cycles.some((cycle) => cycle.id === cycleId && cycle.userId === userId)
  const ownedLine = (userId: string, lineId: string) =>
    store.lines.find((line) => line.id === lineId && owns(userId, line.cycleId))
  const linesOf = (userId: string, cycleId: string) =>
    store.lines
      .filter((line) => line.cycleId === cycleId && owns(userId, cycleId))
      .map((line) => ({ ...line }))

  /** Como o join do Prisma: traz as tags do gasto original que estiver no store. */
  const withExpenseTags = (userId: string, row: BudgetLedgerRow): BudgetLedgerRow => {
    const tagsOf = (id: string | undefined) =>
      store.transactions.find((item) => item.userId === userId && item.id === id)?.tags
    const original = tagsOf(row.refundOf?.id)
    return {
      ...row,
      ...(row.refundOf && original ? { refundOf: { tags: original, ...row.refundOf } } : {}),
      ...(row.allocations
        ? {
            allocations: row.allocations.map((part) => {
              const tags = tagsOf(part.expenseId)
              return tags ? { ...part, expense: { tags, ...part.expense } } : part
            }),
          }
        : {}),
    }
  }

  const repo: BudgetRepository = {
    async getSettings(userId) {
      return store.settings.get(userId) ?? { cycleMode: 'INCOME_CYCLE', cushionCents: 0 }
    },
    async findCycle(userId, startDate) {
      const cycle = store.cycles.find((c) => c.userId === userId && c.startDate === startDate)
      return cycle ? { cycle: { ...cycle }, lines: linesOf(userId, cycle.id) } : null
    },
    async upsertCycle(userId, data, defaults) {
      let cycle = store.cycles.find((c) => c.userId === userId && c.startDate === data.startDate)
      if (!cycle) {
        cycle = {
          id: nextId('cycle'),
          userId,
          startDate: data.startDate,
          endDate: data.endDate,
          flexCents: defaults.flexCents,
          cushionCents: defaults.cushionCents,
          expectedIncomeCents: null,
        }
        store.cycles.push(cycle)
      }
      cycle.endDate = data.endDate
      if (data.flexCents !== undefined) cycle.flexCents = data.flexCents
      if (data.cushionCents !== undefined) cycle.cushionCents = data.cushionCents
      if (data.expectedIncomeCents !== undefined) {
        cycle.expectedIncomeCents = data.expectedIncomeCents
      }
      return { ...cycle }
    },
    async findLatestCycleBefore(userId, startDate) {
      const cycle = store.cycles
        .filter((c) => c.userId === userId && c.startDate < startDate)
        .sort((a, b) => b.startDate.localeCompare(a.startDate))[0]
      return cycle ? { cycle: { ...cycle }, lines: linesOf(userId, cycle.id) } : null
    },
    async createCycleWithLines(userId, data, lines) {
      let cycle = store.cycles.find((c) => c.userId === userId && c.startDate === data.startDate)
      if (!cycle) {
        const created = { id: nextId('cycle'), userId, ...data }
        store.cycles.push(created)
        store.lines.push(
          ...lines.map((line) => ({ id: nextId('line'), cycleId: created.id, ...line })),
        )
        cycle = created
      }
      return { cycle: { ...cycle }, lines: linesOf(userId, cycle.id) }
    },
    async findLine(userId, lineId) {
      const line = ownedLine(userId, lineId)
      return line ? { ...line } : null
    },
    async listLines(userId, cycleId) {
      return linesOf(userId, cycleId)
    },
    async insertLine(userId, cycleId, data) {
      if (!owns(userId, cycleId)) throw new Error('Ciclo de outro usuário')
      const line = { id: nextId('line'), cycleId, ...data }
      store.lines.push(line)
      return { ...line }
    },
    async updateLine(userId, lineId, data) {
      const line = ownedLine(userId, lineId)
      if (!line) return null
      Object.assign(line, data)
      return { ...line }
    },
    async deleteLine(userId, lineId) {
      const line = ownedLine(userId, lineId)
      if (!line) return false
      store.lines.splice(store.lines.indexOf(line), 1)
      return true
    },
    async listExpenseCategories(userId) {
      return store.categories.filter((category) => category.userId === userId).map(withoutOwner)
    },
    async listCycleTransactions(userId, window) {
      const isDueInstallment = (row: (typeof store.transactions)[number]) =>
        row.status === 'PLANNED' && row.isCardInstallment === true && row.date <= window.today
      return store.transactions
        .filter(
          (row) =>
            row.userId === userId &&
            (row.status !== 'PLANNED' || isDueInstallment(row)) &&
            row.date >= window.start &&
            row.date <= window.end &&
            !row.seriesId &&
            !row.refundOfSeriesId &&
            (row.kind === 'EXPENSE' ||
              ((row.kind === 'INCOME' || row.kind === 'ADJUSTMENT') &&
                (row.refundOf?.kind === 'EXPENSE' || Boolean(row.allocations?.length))) ||
              (row.kind === 'INCOME' &&
                row.tags?.includes(REFUND_TAG) === true &&
                row.tags.includes(PIX_TAG)) ||
              (row.kind === 'ADJUSTMENT' && row.tags?.includes(REFUND_TAG) === true)),
        )
        .map((row) => {
          const copy: BudgetLedgerRow & ReadFilterFlags = withoutOwner(row)
          delete copy.isCardInstallment
          delete copy.seriesId
          delete copy.refundOfSeriesId
          const hydrated = withExpenseTags(userId, copy)
          return isDueInstallment(row) ? { ...hydrated, status: 'PENDING' as const } : hydrated
        })
    },
  }
  return { repo, store }
}
