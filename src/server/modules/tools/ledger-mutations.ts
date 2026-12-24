/**
 * Edição e exclusão de lançamento usadas pelas tools: o mesmo que `PATCH`/`DELETE`
 * `/api/transactions/[id]` fazem, inclusive recalcular a memória do estabelecimento.
 */
import type { LedgerService, UpdateTransactionInput } from '@/server/modules/ledger'

export function createLedgerMutations(
  ledger: Pick<LedgerService, 'getTransaction' | 'updateTransaction' | 'deleteTransaction'>,
  refreshMerchantMemory: (userId: string, merchantId: string) => Promise<void>,
) {
  // A memória é um cache do ledger: falhar aqui não desfaz a mutação, já gravada.
  async function refresh(userId: string, merchantId: string | null | undefined) {
    if (!merchantId) return
    try {
      await refreshMerchantMemory(userId, merchantId)
    } catch (error) {
      console.error(
        '[merchants] falha ao recalcular a memória:',
        error instanceof Error ? error.name : 'unknown',
      )
    }
  }

  return {
    async update(userId: string, id: string, patch: UpdateTransactionInput): Promise<void> {
      const result = await ledger.updateTransaction({ userId }, id, patch)
      await refresh(userId, result.transaction.merchantId)
    },
    async remove(userId: string, id: string): Promise<void> {
      const { merchantId } = await ledger.getTransaction({ userId }, id)
      await ledger.deleteTransaction({ userId }, id)
      await refresh(userId, merchantId)
    },
  }
}
