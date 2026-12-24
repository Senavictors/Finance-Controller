/** Dependências reais das tools de contas (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { getAccountsService } from '@/server/modules/accounts/service'
import {
  createCategory,
  createPrismaCategoryRepository,
  updateCategory,
} from '@/server/modules/categories'
import { getLedgerService, getReconciliationService } from '@/server/modules/ledger/service'

import type { ContasDeps } from './contas'

/** Espaço próprio das chaves de idempotência do conector (`occurrenceKey`). */
const requestKey = (clientRequestId: string) => `mcp:${clientRequestId}`

let deps: ContasDeps | undefined

export function getContasDeps(): ContasDeps {
  if (deps) return deps
  const categories = createPrismaCategoryRepository(prisma)
  const accounts = getAccountsService()
  const ledger = getLedgerService()
  const reconciliation = getReconciliationService()

  deps = {
    listAccounts: (userId) => accounts.listAccounts(userId, { includeArchived: true }),
    createAccount: accounts.createAccount,
    updateAccount: accounts.updateAccount,
    setAccountArchived: async (userId, id, archived) =>
      archived
        ? accounts.archiveAccount(userId, id)
        : { ...(await accounts.unarchiveAccount(userId, id)), warnings: [] },
    deleteAccount: accounts.deleteAccount,
    listCategories: (userId) => categories.listByUser(userId),
    createCategory: (userId, input) => createCategory(userId, input, { categories }),
    updateCategory: (userId, id, patch) => updateCategory(userId, id, patch, { categories }),

    async createTransaction(userId, input, clientRequestId) {
      if (!clientRequestId) {
        const { transaction } = await ledger.createTransaction({ userId }, input)
        return { transaction, duplicate: false }
      }
      const key = requestKey(clientRequestId)
      return ledger.runInTransaction({ userId }, async (uow) => {
        await uow.lockOccurrenceKeys([key])
        const existing = await uow.findTransactionByOccurrenceKey(key)
        if (existing) return { transaction: existing, duplicate: true }
        const { transaction } = await uow.createTransaction({ ...input, occurrenceKey: key })
        return { transaction, duplicate: false }
      })
    },

    async createTransfer(userId, input, clientRequestId) {
      const key = clientRequestId ? requestKey(clientRequestId) : null
      return ledger.runInTransaction({ userId }, async (uow) => {
        if (key) {
          await uow.lockOccurrenceKeys([key])
          const existing = await uow.findTransactionByOccurrenceKey(key)
          if (existing?.transferId) {
            const legs = await uow.findTransferLegs(existing.transferId)
            const incoming = legs.find((leg) => leg.id !== existing.id)
            return { outgoingId: existing.id, incomingId: incoming?.id ?? '', duplicate: true }
          }
        }
        const created = await uow.createTransfer({
          ...input,
          ...(key ? { outgoing: { occurrenceKey: key } } : {}),
        })
        return {
          outgoingId: created.outgoing.id,
          incomingId: created.incoming.id,
          duplicate: false,
        }
      })
    },

    getTransaction: (userId, id) => ledger.getTransaction({ userId }, id),
    async updateTransaction(userId, id, patch) {
      await ledger.updateTransaction({ userId }, id, patch)
    },
    async deleteTransaction(userId, id) {
      await ledger.deleteTransaction({ userId }, id)
    },
    async listTransactions(userId, period) {
      const items = []
      let cursor: string | undefined
      do {
        const page = await ledger.listTransactions(
          { userId },
          { ...period, limit: 100, ...(cursor ? { cursor } : {}) },
        )
        items.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return items
    },
    getBalanceAsOf: (userId, accountId, date) =>
      reconciliation.getBalanceAsOf({ userId }, accountId, date),
    reconcileAccount: (userId, input) => reconciliation.reconcileAccount({ userId }, input),
    listReconciliations: (userId, accountId) =>
      reconciliation.listReconciliations({ userId }, accountId),
  }
  return deps
}
