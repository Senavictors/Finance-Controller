/** Dependências reais das tools de estorno (abre conexão ao importar). */
import { getAccountsService } from '@/server/modules/accounts/service'
import { getLedgerService } from '@/server/modules/ledger/service'

import type { EstornosDeps } from './estornos'

export type { EstornosDeps }

let deps: EstornosDeps | undefined

export function getEstornosDeps(): EstornosDeps {
  if (deps) return deps
  const ledger = getLedgerService()
  deps = {
    async listAccounts(userId) {
      const { accounts } = await getAccountsService().listAccounts(userId, {
        includeArchived: true,
      })
      return accounts.map((account) => ({ id: account.id, name: account.name }))
    },
    suggest: (userId, input) => ledger.suggestRefundLinks({ userId }, input),
    apply: (userId, input) => ledger.applyRefundLinks({ userId }, input),
    link: (userId, refundId, expenseId, amountCents) =>
      ledger.linkRefund({ userId }, refundId, expenseId, amountCents),
    setParts: (userId, refundId, parts) => ledger.setRefundParts({ userId }, refundId, parts),
    unlink: (userId, refundId, expenseId) => ledger.unlinkRefund({ userId }, refundId, expenseId),
  }
  return deps
}
