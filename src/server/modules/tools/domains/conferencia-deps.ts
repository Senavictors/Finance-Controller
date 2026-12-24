/** Dependências reais das tools de conciliação (abre conexão ao importar). */
import { getAccountsService } from '@/server/modules/accounts/service'
import { getReconciliationService } from '@/server/modules/ledger/service'

import type { ConferenciaDeps } from './conferencia'

let deps: ConferenciaDeps | undefined

export function getConferenciaDeps(): ConferenciaDeps {
  if (deps) return deps
  const accounts = getAccountsService()
  const reconciliation = getReconciliationService()

  deps = {
    listAccounts: (userId) => accounts.listAccounts(userId, { includeArchived: true }),
    undoReconciliation: (userId, input) => reconciliation.undoReconciliation({ userId }, input),
    findSuspects: (userId, input) => reconciliation.findSuspects({ userId }, input),
    listLockedTransactions: (userId, accountId) =>
      reconciliation.listLockedTransactions({ userId }, accountId),
  }
  return deps
}
