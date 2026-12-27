/** Dependências reais das tools de contas (abre conexão ao importar). */
import { prisma } from '@/server/db'
import { createRunOnce } from '@/server/modules/idempotency'
import { createPrismaIdempotencyRepository } from '@/server/modules/idempotency/infra/prisma-idempotency-repository'
import { getAccountsService } from '@/server/modules/accounts/service'
import {
  createCategory,
  createPrismaCategoryRepository,
  updateCategory,
} from '@/server/modules/categories'
import { requestAlias, type LedgerTxn } from '@/server/modules/ledger'
import { getLedgerService, getReconciliationService } from '@/server/modules/ledger/service'
import { getMerchantsService } from '@/server/modules/merchants/service'
import { matchIncomingTransaction } from '@/server/modules/recurring'
import { getRecurringDeps } from '@/server/modules/recurring/infra/default-deps'

import { createLedgerMutations } from '../ledger-mutations'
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
  const mutations = createLedgerMutations(ledger, (userId, merchantId) =>
    getMerchantsService().refreshMerchantMemory(userId, merchantId),
  )

  deps = {
    runOnce: createRunOnce(createPrismaIdempotencyRepository(prisma)),
    listAccounts: (userId, opts) =>
      accounts.listAccounts(userId, { ...opts, includeArchived: true }),
    reorderAccounts: (userId, ids) => accounts.reorderAccounts(userId, ids),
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
      // Depois de gravar: o previsto correspondente é confirmado em vez de duplicar.
      const matched = async (transaction: LedgerTxn) => {
        try {
          const match = await matchIncomingTransaction(userId, transaction.id, getRecurringDeps())
          if (match.transactionId === transaction.id) return { transaction, match }
          return {
            transaction: await ledger.getTransaction({ userId }, match.transactionId),
            match,
          }
        } catch (error) {
          console.error('[tools] matching de previsto falhou', (error as Error).name)
          return { transaction }
        }
      }
      if (!clientRequestId) {
        const { transaction } = await ledger.createTransaction({ userId }, input)
        return { ...(await matched(transaction)), duplicate: false }
      }
      const key = requestKey(clientRequestId)
      const saved = await ledger.runInTransaction({ userId }, async (uow) => {
        await uow.lockOccurrenceKeys([key])
        const existing = await uow.findTransactionByOccurrenceKey(key)
        if (existing) return { transaction: existing, duplicate: true }
        const alias = requestAlias(key)
        const absorbed = await uow.listTransactions({ importHash: alias, limit: 1 })
        if (absorbed.items[0]) return { transaction: absorbed.items[0], duplicate: true }
        const { transaction } = await uow.createTransaction({ ...input, occurrenceKey: key })
        return { transaction, duplicate: false }
      })
      return saved.duplicate ? saved : { ...(await matched(saved.transaction)), duplicate: false }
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
    getRefundLinks: (userId, id) => ledger.getRefundLinks({ userId }, id),
    updateTransaction: mutations.update,
    deleteTransaction: mutations.remove,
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
